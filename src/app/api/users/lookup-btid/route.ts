import { NextRequest, NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawBtId = typeof body?.btId === "string" ? body.btId : "";
    const cleanBtId = rawBtId.trim().toUpperCase();

    if (!cleanBtId) {
      return NextResponse.json(
        { found: false, error: "BT ID is required." },
        { status: 400 }
      );
    }

    const adminDb = getAdminDb();
    if (!adminDb) {
      return NextResponse.json(
        { error: "Server database unavailable." },
        { status: 503 }
      );
    }

    const usersRef = adminDb.collection("users");
    const snap = await usersRef.where("btId", "==", cleanBtId).limit(5).get();

    const pickActive = (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => {
      for (const d of docs) {
        const data = d.data() || {};
        if (data.isDeleted !== true && data.status !== "deleted") {
          return { id: d.id, data };
        }
      }
      return null;
    };

    let match = !snap.empty ? pickActive(snap.docs) : null;

    // Fallback: case-insensitive / whitespace-tolerant scan if exact btId match wasn't found
    if (!match) {
      const lowercaseSnap = await usersRef.where("btId", "==", rawBtId.trim().toLowerCase()).limit(5).get();
      if (!lowercaseSnap.empty) {
        match = pickActive(lowercaseSnap.docs);
      }
    }

    if (!match) {
      return NextResponse.json({ found: false });
    }

    const { id, data } = match;
    const displayName =
      data.displayName ||
      data.name ||
      [data.firstName, data.lastName].filter(Boolean).join(" ").trim() ||
      cleanBtId;

    return NextResponse.json({
      found: true,
      user: {
        uid: data.uid || id,
        email: data.email || "",
        displayName,
        btId: String(data.btId || cleanBtId).trim().toUpperCase(),
        department: data.department || "",
        year: data.year || "",
        role: data.role || "STUDENT",
        isCollegeStudent: data.isCollegeStudent ?? true,
        profileCompleted: data.profileCompleted ?? true,
        createdAt: data.createdAt || new Date().toISOString(),
      },
    });
  } catch (err: any) {
    console.error("[API /users/lookup-btid] Error:", err);
    return NextResponse.json(
      { error: "Failed to verify BT ID on server." },
      { status: 503 }
    );
  }
}
