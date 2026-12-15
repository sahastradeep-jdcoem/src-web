export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { mockEvents } from "@/data/events";
import { getEventFromFirestore, getSiteContentFromFirestore } from "@/lib/firebase/firestore";
import { isRegistrationStartPending } from "@/lib/eventsStore";
import { PublicPaymentConfig } from "@/lib/paymentConfigStore";
import { serverTimestamp } from "@/lib/firebase/serverDb";

const MAX_CONCURRENT_CHECKOUTS = 3;
const CHECKOUT_SESSION_TTL_MS = 4 * 60 * 1000; // 4 minutes per slot

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { 
      amount, 
      eventId, 
      eventName, 
      participantName, 
      email, 
      phone, 
      btId, 
      teamType,
      teamSize,
      tenureId,
      upiId: clientUpiId,
      payeeName: clientPayeeName,
      paytmMid: clientMid,
      registrationId,
      registrationData,
      previousOrderId,
      queueTicketId,
    } = body;

    if (!amount || Number(amount) <= 0) {
      return NextResponse.json(
        { error: "Invalid registration fee amount." },
        { status: 400 }
      );
    }

    // Server-side duplicate registration check (prevents multiple passes via multiple tabs/sessions)
    const cleanEmail = String(email || "").trim().toLowerCase();
    const cleanBt = String(btId || "").trim().toUpperCase();
    const cleanEventId = String(eventId || "").trim().toLowerCase();
    const cleanEventName = String(eventName || "").trim().toLowerCase();

    if (cleanEmail || (cleanBt && cleanBt !== "STUDENT")) {
      try {
        const { db } = await import("@/lib/firebase/config");
        const { collection, query, where, getDocs, limit } = await import("@/lib/firebase/serverDb");
        if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
          const isEventRecordMatch = (data: any, docId?: string): boolean => {
            if (!data || data.status === "CANCELLED" || data.paymentStatus === "FAILED" || data.paymentStatus === "REFUNDED" || data.refundStatus === "PROCESSED") return false;
            const idLower = String(docId || data.id || data.registrationId || "").trim().toLowerCase();
            const rId = String(data.eventId || "").trim().toLowerCase();
            const rSlug = String(data.eventSlug || "").trim().toLowerCase();
            const rName = String(data.eventName || data.eventTitle || "").trim().toLowerCase();
            if (
              idLower.startsWith("hub_sub_") ||
              idLower.startsWith("hub_poll_") ||
              rId.startsWith("hub_") ||
              rName.startsWith("[hub]") ||
              data.paymentId === "FREE_HUB_SUBMISSION" ||
              data.customAnswers?.isHubSubmission === true
            ) {
              return false;
            }
            if (cleanEventId && (rId === cleanEventId || rSlug === cleanEventId)) return true;
            if (cleanEventName && rName && rName === cleanEventName) return true;
            return false;
          };

          const isStudentMatch = (data: any): boolean => {
            const rEmail = String(data.email || "").trim().toLowerCase();
            const rBt = String(data.btId || "").trim().toUpperCase();
            if (cleanEmail && rEmail === cleanEmail) return true;
            if (cleanBt && cleanBt !== "STUDENT" && rBt === cleanBt) return true;
            const members = Array.isArray(data.teamMembers) ? data.teamMembers : Array.isArray(data.members) ? data.members : [];
            return members.some((m: any) => {
              const mEmail = String(m?.email || "").trim().toLowerCase();
              const mBt = String(m?.btId || "").trim().toUpperCase();
              return (cleanEmail && mEmail === cleanEmail) || (cleanBt && cleanBt !== "STUDENT" && mBt === cleanBt);
            });
          };

          // Check active_checkout_sessions (allow read: if true) for already-COMPLETED sessions for this student + event
          // Verify via single-doc getDoc (allow get: if true) that the registration still exists and wasn't deleted by admin
          try {
            const { doc, getDoc } = await import("@/lib/firebase/serverDb");
            const completedSnap = await getDocs(
              eventId
                ? query(collection(db, "active_checkout_sessions"), where("status", "==", "COMPLETED"), where("eventId", "==", eventId), limit(50))
                : query(collection(db, "active_checkout_sessions"), where("status", "==", "COMPLETED"), limit(50))
            );
            const matchingCompletedDocs = completedSnap.docs.filter((d: any) => {
              const s = d.data();
              const sEmail = String(s.email || "").trim().toLowerCase();
              const sBt = String(s.btId || "").trim().toUpperCase();
              const sEventId = String(s.eventId || "").trim().toLowerCase();
              const sEventName = String(s.eventName || "").trim().toLowerCase();
              const sameEvent =
                (cleanEventId && sEventId === cleanEventId) ||
                (cleanEventName && sEventName === cleanEventName);
              if (!sameEvent) return false;
              if (cleanEmail && sEmail === cleanEmail) return true;
              if (cleanBt && cleanBt !== "STUDENT" && sBt === cleanBt) return true;
              const rd = s.registrationData;
              if (rd && isStudentMatch(rd)) return true;
              return false;
            });

            for (const compDoc of matchingCompletedDocs) {
              const dupData = compDoc.data();
              const targetRegId = dupData?.registrationId || dupData?.registrationData?.id;
              if (targetRegId) {
                const regSnap = await getDoc(doc(db, "registrations", targetRegId));
                if (!regSnap.exists()) {
                  // Registration was deleted by admin — do not ghost-block the student
                  continue;
                }
                const regData = regSnap.data();
                if (regData?.status === "CANCELLED" || regData?.paymentStatus === "FAILED") {
                  continue;
                }
              }
              return NextResponse.json(
                {
                  success: false,
                  error: `A confirmed pass already exists for ${eventName || "this event"} (Order ID: ${compDoc.id}${targetRegId ? `, Registration ID: ${targetRegId}` : ""}). Duplicate registrations are not allowed.`,
                },
                { status: 409 }
              );
            }
          } catch {}

          const dupQueries: Promise<any>[] = [];
          if (cleanEmail) {
            dupQueries.push(getDocs(query(collection(db, "registrations"), where("email", "==", cleanEmail), limit(10))));
            dupQueries.push(getDocs(query(collection(db, "registrations"), where("allMemberEmails", "array-contains", cleanEmail), limit(10))));
          }
          if (cleanBt && cleanBt !== "STUDENT") {
            dupQueries.push(getDocs(query(collection(db, "registrations"), where("btId", "==", cleanBt), limit(10))));
            dupQueries.push(getDocs(query(collection(db, "registrations"), where("allMemberBtIds", "array-contains", cleanBt), limit(10))));
          }

          const dupSnaps = await Promise.allSettled(dupQueries);
          for (const res of dupSnaps) {
            if (res.status === "fulfilled" && res.value?.docs) {
              const found = res.value.docs.find((d: any) => {
                const data = d.data();
                return isEventRecordMatch(data, d.id) && isStudentMatch(data);
              });
              if (found) {
                return NextResponse.json(
                  {
                    success: false,
                    error: `A confirmed pass already exists for ${eventName || "this event"} (Registration ID: ${found.id}). Duplicate registrations are not allowed.`,
                  },
                  { status: 409 }
                );
              }
            }
          }
        }
      } catch (dupErr) {
        console.warn("Notice: duplicate check warning in paytm initiate-transaction:", dupErr);
      }
    }

    if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) {
      return NextResponse.json({ error: "Invalid payment amount" }, { status: 400 });
    }
    const parsedTeamSize = Math.floor(Number(teamSize) || 1);
    if (parsedTeamSize < 1 || parsedTeamSize > 50) {
      return NextResponse.json({ error: "Invalid team size" }, { status: 400 });
    }

    // Server-side price validation (Firestore event authoritative, fallback to static mockEvents)
    if (eventId) {
      const canonicalEvent =
        (await getEventFromFirestore(String(eventId)).catch(() => null)) ||
        mockEvents.find((e) => e.id === eventId || e.slug === eventId);
      if (canonicalEvent) {
        if (isRegistrationStartPending(canonicalEvent)) {
          return NextResponse.json(
            {
              success: false,
              error: `Registrations for ${canonicalEvent.name || "this event"} have not opened yet.`,
            },
            { status: 409 }
          );
        }
        if (canonicalEvent.status === "Registration Closed" || canonicalEvent.status === "Cancelled" || canonicalEvent.isCancelled) {
          return NextResponse.json(
            {
              success: false,
              error: `Registrations for ${canonicalEvent.name || "this event"} are closed.`,
            },
            { status: 409 }
          );
        }

        // Server-side response cap check (prevents exceeding maxRegistrations under concurrency)
        if (typeof canonicalEvent.maxRegistrations === "number" && canonicalEvent.maxRegistrations > 0) {
          try {
            const { db } = await import("@/lib/firebase/config");
            const { collection, query, where, getDocs, getCountFromServer, limit, doc, updateDoc } = await import("@/lib/firebase/serverDb");
            if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
              const targetSlug = String(canonicalEvent.slug || "").trim();
              const targetId = String(canonicalEvent.id || eventId || "").trim();

              let activeCount = 0;
              let needsExactScan = false;
              try {
                const countQueries: Promise<number>[] = [];
                if (targetSlug) {
                  countQueries.push(
                    getCountFromServer(query(collection(db, "registrations"), where("eventSlug", "==", targetSlug)))
                      .then((s) => Number(s.data().count || 0))
                      .catch(() => -1)
                  );
                }
                if (targetId && targetId !== targetSlug) {
                  countQueries.push(
                    getCountFromServer(query(collection(db, "registrations"), where("eventId", "==", targetId)))
                      .then((s) => Number(s.data().count || 0))
                      .catch(() => -1)
                  );
                }
                const counts = await Promise.all(countQueries);
                if (counts.some((c) => c < 0)) {
                  needsExactScan = true;
                } else {
                  const upperBound = counts.reduce((m, c) => Math.max(m, c), 0);
                  if (upperBound < canonicalEvent.maxRegistrations) {
                    activeCount = upperBound;
                  } else {
                    needsExactScan = true;
                  }
                }
              } catch {
                needsExactScan = true;
              }

              if (needsExactScan) {
                const capQueries: Promise<any>[] = [];
                if (targetSlug) capQueries.push(getDocs(query(collection(db, "registrations"), where("eventSlug", "==", targetSlug), limit(1000))));
                if (targetId && targetId !== targetSlug) capQueries.push(getDocs(query(collection(db, "registrations"), where("eventId", "==", targetId), limit(1000))));

                const capSnaps = await Promise.allSettled(capQueries);
                const seenCapIds = new Set<string>();
                activeCount = 0;
                for (const res of capSnaps) {
                  if (res.status === "fulfilled" && res.value?.docs) {
                    for (const d of res.value.docs) {
                      if (seenCapIds.has(d.id)) continue;
                      seenCapIds.add(d.id);
                      const data = d.data();
                      const idLower = String(d.id || "").toLowerCase();
                      if (
                        data?.status !== "CANCELLED" &&
                        data?.paymentStatus !== "FAILED" &&
                        !idLower.startsWith("hub-") &&
                        !data?.isTestPass
                      ) {
                        activeCount++;
                      }
                    }
                  }
                }
              }

              if (activeCount >= canonicalEvent.maxRegistrations) {
                try {
                  const evDocId = String(canonicalEvent.id || eventId).trim();
                  if (evDocId) {
                    await updateDoc(doc(db, "events", evDocId), {
                      status: "Registration Closed",
                      updatedAt: new Date().toISOString(),
                      deltaServerAt: serverTimestamp(),
                    });
                  }
                } catch {}
                return NextResponse.json(
                  {
                    success: false,
                    error: `Registrations are now closed — maximum response limit (${canonicalEvent.maxRegistrations}) reached for this event.`,
                  },
                  { status: 409 }
                );
              }
            }
          } catch (capErr) {
            console.warn("Notice: server-side capacity check warning in initiate-transaction:", capErr);
          }
        }
      }

      if (canonicalEvent && canonicalEvent.isPaid) {
        let expectedFee = Number(canonicalEvent.feeAmount || 0);
        if (teamType === "Team" && canonicalEvent.feePricingModel === "per_team" && canonicalEvent.teamFeeAmount) {
          expectedFee = Number(canonicalEvent.teamFeeAmount);
        } else if (teamType === "Team" && canonicalEvent.feePricingModel === "per_person") {
          expectedFee = Number(canonicalEvent.feeAmount || 0) * parsedTeamSize;
        }

        if (expectedFee > 0 && Math.abs(Number(amount) - expectedFee) > 0.01) {
          return NextResponse.json(
            { error: `Registration fee mismatch detected. Expected ₹${expectedFee}, received ₹${amount}.` },
            { status: 400 }
          );
        }
      }
    }

    // Default configuration for Paytm for Business
    let mid = process.env.PAYTM_MID || process.env.NEXT_PUBLIC_PAYTM_MID || "YICGYk78325672706387";
    let upiId = process.env.NEXT_PUBLIC_PAYTM_UPI_ID || "paytm.s3tuv70@pty";
    let payeeName = "SRC JDCOEM";

    try {
      const remoteConfig = await getSiteContentFromFirestore<PublicPaymentConfig>("payment_config");
      if (remoteConfig) {
        if (remoteConfig.paytmUpiId?.trim()) upiId = remoteConfig.paytmUpiId.trim();
        if (remoteConfig.paytmMerchantName?.trim()) payeeName = remoteConfig.paytmMerchantName.trim();
        if (remoteConfig.paytmMid?.trim()) mid = remoteConfig.paytmMid.trim();
      }
    } catch (fsErr) {
      console.warn("Firestore payment_config read notice in API route:", fsErr);
    }

    // Security: Do NOT allow client-supplied upiId/payeeName/mid to overwrite server/Firestore payment_config!
    void clientUpiId;
    void clientPayeeName;
    void clientMid;

    // Enforce 3-slot Concurrency Queue + Collision-free Micro-Paisa Dynamic Offset Engine
    const baseAmount = Number(amount);
    let finalPayableAmount = baseAmount;
    let microPaisaOffset = 0;
    let cachedWaitingDocs: any[] | null = null;

    if (baseAmount > 0) {
      try {
        const { db } = await import("@/lib/firebase/config");
        const { collection, query, where, getDocs, limit, doc, setDoc } = await import("@/lib/firebase/serverDb");
        if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
          const baseInt = Math.floor(baseAmount);
          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString();

          const [waitingSnap, completedSnap] = await Promise.all([
            getDocs(
              query(
                collection(db, "active_checkout_sessions"),
                where("status", "==", "WAITING"),
                limit(150)
              )
            ),
            getDocs(
              query(
                collection(db, "active_checkout_sessions"),
                where("status", "==", "COMPLETED"),
                limit(150)
              )
            ),
          ]);
          cachedWaitingDocs = waitingSnap.docs;

          const usedOffsets = new Set<number>();
          const expiredCleanups: Promise<any>[] = [];
          let activeOtherSlots = 0;

          waitingSnap.docs.forEach((d) => {
            const sData = d.data();
            const expMs = sData.expiresAt
              ? new Date(sData.expiresAt).getTime()
              : (sData.createdAt ? new Date(sData.createdAt).getTime() + CHECKOUT_SESSION_TTL_MS : 0);

            if (expMs <= nowMs) {
              expiredCleanups.push(
                setDoc(
                  d.ref,
                  { status: "EXPIRED", expiredAt: nowIso, expiredReason: "TTL_EXPIRED" },
                  { merge: true }
                ).catch(() => {})
              );
              return;
            }

            // Unexpired WAITING slot: reserve its micro-paisa offset
            const sAmt = Number(sData.amount || 0);
            if (Math.floor(sAmt) === baseInt) {
              const diffPaise = Math.round((sAmt - baseInt) * 100);
              if (diffPaise >= 1 && diffPaise <= 99) {
                usedOffsets.add(diffPaise);
              }
            }

            // Count slots occupied by OTHER users
            const sEmail = String(sData.email || "").trim().toLowerCase();
            const sBt = String(sData.btId || "").trim().toUpperCase();
            const sEventId = String(sData.eventId || "").trim().toLowerCase();
            const sameStudent =
              (cleanEmail && sEmail === cleanEmail) ||
              (cleanBt && cleanBt !== "STUDENT" && sBt === cleanBt);
            const sameEvent = !cleanEventId || !sEventId || sEventId === cleanEventId;

            if (!(sameStudent && sameEvent) && d.id !== previousOrderId) {
              activeOtherSlots++;
            }
          });

          if (expiredCleanups.length > 0) {
            await Promise.allSettled(expiredCleanups);
          }

          // Hard server-side concurrency barrier: only 3 active QR checkouts allowed at once
          if (activeOtherSlots >= MAX_CONCURRENT_CHECKOUTS) {
            return NextResponse.json(
              {
                queued: true,
                error: "Payment counter is currently busy (3/3 active checkouts). Please wait in the queue.",
                activeSlotsUsed: activeOtherSlots,
                maxSlots: MAX_CONCURRENT_CHECKOUTS,
              },
              { status: 429 }
            );
          }

          // Also reserve micro-paisa offsets used by COMPLETED sessions within the last 10 minutes
          // so a rapid succession payment never clashes with a late-arriving Bank SMS
          completedSnap.docs.forEach((d) => {
            const sData = d.data();
            const compMs = sData.completedAt
              ? new Date(sData.completedAt).getTime()
              : (sData.createdAt ? new Date(sData.createdAt).getTime() : 0);
            if (compMs && nowMs - compMs <= 10 * 60 * 1000) {
              const sAmt = Number(sData.amount || 0);
              if (Math.floor(sAmt) === baseInt) {
                const diffPaise = Math.round((sAmt - baseInt) * 100);
                if (diffPaise >= 1 && diffPaise <= 99) {
                  usedOffsets.add(diffPaise);
                }
              }
            }
          });

          // Find the lowest available offset between 1 and 99 paise
          for (let p = 1; p <= 99; p++) {
            if (!usedOffsets.has(p)) {
              microPaisaOffset = p;
              break;
            }
          }
          if (microPaisaOffset === 0) {
            microPaisaOffset = Math.floor(1 + Math.random() * 98);
          }

          finalPayableAmount = Number((baseInt + microPaisaOffset / 100).toFixed(2));
        }
      } catch (offsetErr) {
        console.warn("Micro-paisa offset calculation notice:", offsetErr);
      }
    }

    const formattedAmount = finalPayableAmount.toFixed(2);
    const orderId = `SRC-PTM-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;

    // Build standard NPCI-compliant UPI deep links with locked amount
    const sanitizedPayee = encodeURIComponent(payeeName);
    const note = encodeURIComponent(`${orderId} ${eventName || "SRC Event"}`.slice(0, 50));
    
    // Core parameters for locked payment: pa (VPA), pn (Payee Name), am (Amount), cu (Currency), tn (Transaction Note)
    const baseUpiParams = `pa=${encodeURIComponent(upiId)}&pn=${sanitizedPayee}&am=${formattedAmount}&cu=INR&tn=${note}`;

    const userAgent = req.headers.get("user-agent") || "";
    const isIOS = /iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && /Mobile/i.test(userAgent));

    const upiLink = `upi://pay?${baseUpiParams}`;
    
    // For iOS Safari: use native iOS registered schemes (tez://, phonepe://, paytmmp://)
    // For Android Chrome: use package-targeted Android intents to launch apps directly
    let gpayLink = `intent://pay?${baseUpiParams}#Intent;scheme=upi;package=com.google.android.apps.nbu.paisa.user;end`;
    let phonepeLink = `intent://pay?${baseUpiParams}#Intent;scheme=upi;package=com.phonepe.app;end`;
    let paytmLink = `intent://pay?${baseUpiParams}#Intent;scheme=upi;package=net.one97.paytm;end`;
    let bhimLink = `intent://pay?${baseUpiParams}#Intent;scheme=upi;package=in.org.npci.upiapp;end`;

    if (isIOS) {
      gpayLink = `tez://upi/pay?${baseUpiParams}`;
      phonepeLink = `phonepe://pay?${baseUpiParams}`;
      paytmLink = `paytmmp://pay?${baseUpiParams}`;
      bhimLink = `upi://pay?${baseUpiParams}`;
    }

    const expiresAt = new Date(Date.now() + CHECKOUT_SESSION_TTL_MS).toISOString();

    // Register active checkout session in Firestore for zero-touch auto-detection
    try {
      const { db } = await import("@/lib/firebase/config");
      const { doc, getDoc, setDoc, collection, query, where, getDocs, limit } = await import("@/lib/firebase/serverDb");
      if (db && process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
        const nowIso = new Date().toISOString();

        // Expire any prior WAITING sessions for this student + event (uses Transition 1: WAITING -> EXPIRED)
        try {
          if (previousOrderId && typeof previousOrderId === "string" && !previousOrderId.includes("/")) {
            const prevRef = doc(db, "active_checkout_sessions", previousOrderId);
            const prevSnap = await getDoc(prevRef).catch(() => null);
            if (prevSnap?.exists() && prevSnap.data()?.status === "WAITING") {
              await setDoc(prevRef, {
                status: "EXPIRED",
                expiredAt: nowIso,
                supersededBy: orderId,
              }, { merge: true }).catch(() => {});
            }
          }

          if (cleanEmail || (cleanBt && cleanBt !== "STUDENT")) {
            const waitingDocs =
              cachedWaitingDocs ??
              (
                await getDocs(
                  query(
                    collection(db, "active_checkout_sessions"),
                    where("status", "==", "WAITING"),
                    limit(150)
                  )
                )
              ).docs;
            const supersedePromises: Promise<any>[] = [];
            waitingDocs.forEach((d) => {
              const s = d.data();
              const sEmail = String(s.email || "").trim().toLowerCase();
              const sBt = String(s.btId || "").trim().toUpperCase();
              const sEventId = String(s.eventId || "").trim().toLowerCase();
              const sameStudent = (cleanEmail && sEmail === cleanEmail) || (cleanBt && cleanBt !== "STUDENT" && sBt === cleanBt);
              const sameEvent = !cleanEventId || !sEventId || sEventId === cleanEventId;
              if (sameStudent && sameEvent) {
                supersedePromises.push(
                  setDoc(d.ref, {
                    status: "EXPIRED",
                    expiredAt: nowIso,
                    supersededBy: orderId,
                  }, { merge: true }).catch(() => {})
                );
              }
            });
            if (supersedePromises.length > 0) {
              await Promise.allSettled(supersedePromises);
            }
          }
        } catch (supErr) {
          console.warn("Notice: session superseding warning:", supErr);
        }

        await setDoc(doc(db, "active_checkout_sessions", orderId), {
          orderId,
          amount: finalPayableAmount,
          baseAmount,
          microPaisaOffset,
          eventId: eventId || "",
          eventName: eventName || "",
          participantName: participantName || "",
          email: email || "",
          phone: phone || "",
          btId: btId || "",
          registrationId: registrationId || null,
          queueTicketId: queueTicketId || null,
          registrationData: registrationData ? {
            ...registrationData,
            amountPaid: finalPayableAmount,
            orderId,
          } : null,
          status: "WAITING",
          createdAt: nowIso,
          expiresAt,
        });

        // Release queue ticket seamlessly now that WAITING session occupies the slot
        if (queueTicketId && typeof queueTicketId === "string") {
          await setDoc(
            doc(db, "checkout_queue", queueTicketId),
            {
              status: "RELEASED",
              releasedAt: nowIso,
              convertedOrderId: orderId,
            },
            { merge: true }
          ).catch(() => {});
        }
      }
    } catch (sessionErr) {
      console.warn("Notice: could not record active_checkout_sessions:", sessionErr);
    }

    return NextResponse.json({
      success: true,
      orderId,
      amount: finalPayableAmount,
      baseAmount,
      microPaisaOffset,
      formattedAmount,
      currency: "INR",
      upiId,
      payeeName,
      upiLink,
      gpayLink,
      phonepeLink,
      paytmLink,
      bhimLink,
      mid,
      expiresAt,
    });

  } catch (error: any) {
    console.error("Paytm transaction initialization failed:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to initialize Paytm payment gateway." },
      { status: 500 }
    );
  }
}
