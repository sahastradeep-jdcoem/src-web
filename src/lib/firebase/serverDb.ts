/**
 * Drop-in server-side Firestore compatibility bridge.
 * Uses `firebase-admin/firestore` (`getAdminDb()`) whenever FIREBASE_SERVICE_ACCOUNT_KEY
 * is configured, bypassing client-side Firestore rules safely on the server.
 * Falls back to `firebase/firestore` only when Admin SDK is unconfigured (e.g. local dev without key).
 *
 * IMPORTANT: Do NOT import `config.ts` or `firebase/auth` at the top level here.
 * Those modules call getAuth(app) which registers browser-only dependencies and
 * crashes in Node.js serverless runtime (Vercel). All client SDK imports are lazy.
 */
import { getAdminDb } from "./admin";
import { FieldValue } from "firebase-admin/firestore";
import * as ClientFS from "firebase/firestore";

/** Lazily import client db only when needed (avoids firebase/auth crash on server) */
function getClientDb(): any {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("./config").db;
}

export const db: any = new Proxy({} as any, {
  get(_target, prop) {
    return (getClientDb() as any)[prop];
  },
});

export interface ServerDocSnapshot {
  id: string;
  ref: any;
  exists: () => boolean;
  data: () => Record<string, any>;
}

export interface ServerQuerySnapshot {
  empty: boolean;
  size: number;
  docs: ServerDocSnapshot[];
  forEach: (cb: (doc: ServerDocSnapshot) => void) => void;
}

function wrapAdminDocSnap(snap: any): ServerDocSnapshot {
  return {
    id: snap.id,
    ref: snap.ref,
    exists: () => Boolean(snap.exists),
    data: () => (snap.data ? snap.data() : {}) as Record<string, any>,
  };
}

function wrapAdminQuerySnap(snap: any): ServerQuerySnapshot {
  const docs: ServerDocSnapshot[] = (snap.docs || []).map(wrapAdminDocSnap);
  return {
    empty: Boolean(snap.empty),
    size: Number(snap.size || docs.length),
    docs,
    forEach: (cb: (doc: ServerDocSnapshot) => void) => docs.forEach(cb),
  };
}

export function collection(_db: any, path: string, ...segments: string[]) {
  const fullPath = [path, ...segments].join("/");
  const adminDb = getAdminDb();
  if (adminDb) return adminDb.collection(fullPath);
  return ClientFS.collection(getClientDb() as any, path, ...segments);
}

export function doc(_dbOrCol: any, path: string, ...segments: string[]) {
  const adminDb = getAdminDb();
  if (adminDb) {
    if (_dbOrCol && typeof _dbOrCol.doc === "function" && !("firestore" in _dbOrCol && _dbOrCol.type === undefined)) {
      // CollectionReference
      return _dbOrCol.doc([path, ...segments].join("/"));
    }
    const fullPath = [path, ...segments].join("/");
    return adminDb.doc(fullPath);
  }
  return ClientFS.doc(_dbOrCol || (getClientDb() as any), path, ...segments);
}

export function where(fieldPath: string, opStr: any, value: any) {
  return { __type: "where", fieldPath, opStr, value };
}

export function orderBy(fieldPath: string, directionStr: "asc" | "desc" = "asc") {
  return { __type: "orderBy", fieldPath, directionStr };
}

export function limit(n: number) {
  return { __type: "limit", n };
}

export function query(target: any, ...constraints: any[]) {
  const adminDb = getAdminDb();
  if (adminDb && target && typeof target.where === "function") {
    let q = target;
    for (const c of constraints) {
      if (!c) continue;
      if (c.__type === "where") q = q.where(c.fieldPath, c.opStr, c.value);
      else if (c.__type === "orderBy") q = q.orderBy(c.fieldPath, c.directionStr);
      else if (c.__type === "limit") q = q.limit(c.n);
    }
    return q;
  }
  const clientConstraints = constraints.map((c) => {
    if (c?.__type === "where") return ClientFS.where(c.fieldPath, c.opStr, c.value);
    if (c?.__type === "orderBy") return ClientFS.orderBy(c.fieldPath, c.directionStr);
    if (c?.__type === "limit") return ClientFS.limit(c.n);
    return c;
  });
  return ClientFS.query(target, ...clientConstraints);
}

export async function getDoc(docRef: any): Promise<ServerDocSnapshot> {
  const adminDb = getAdminDb();
  if (adminDb && docRef && typeof docRef.get === "function") {
    const snap = await docRef.get();
    return wrapAdminDocSnap(snap);
  }
  return (await ClientFS.getDoc(docRef)) as unknown as ServerDocSnapshot;
}

export async function getDocs(queryRef: any): Promise<ServerQuerySnapshot> {
  const adminDb = getAdminDb();
  if (adminDb && queryRef && typeof queryRef.get === "function") {
    const snap = await queryRef.get();
    return wrapAdminQuerySnap(snap);
  }
  return (await ClientFS.getDocs(queryRef)) as unknown as ServerQuerySnapshot;
}

export async function getCountFromServer(queryRef: any): Promise<{ data: () => { count: number } }> {
  const adminDb = getAdminDb();
  if (adminDb && queryRef && typeof queryRef.count === "function") {
    const snap = await queryRef.count().get();
    const countVal = Number(snap?.data?.()?.count || 0);
    return { data: () => ({ count: countVal }) };
  }
  const clientSnap = await ClientFS.getCountFromServer(queryRef);
  return { data: () => ({ count: Number(clientSnap?.data?.()?.count || 0) }) };
}

export async function setDoc(docRef: any, data: any, options?: { merge?: boolean }) {
  const adminDb = getAdminDb();
  if (adminDb && docRef && typeof docRef.set === "function") {
    if (options?.merge) return docRef.set(data, { merge: true });
    return docRef.set(data);
  }
  return options ? ClientFS.setDoc(docRef, data, options) : ClientFS.setDoc(docRef, data);
}

export async function updateDoc(docRef: any, data: any) {
  const adminDb = getAdminDb();
  if (adminDb && docRef && typeof docRef.update === "function") {
    return docRef.update(data);
  }
  return ClientFS.updateDoc(docRef, data);
}

export async function deleteDoc(docRef: any) {
  const adminDb = getAdminDb();
  if (adminDb && docRef && typeof docRef.delete === "function") {
    return docRef.delete();
  }
  return ClientFS.deleteDoc(docRef);
}

export function writeBatch(_db?: any) {
  const adminDb = getAdminDb();
  if (adminDb) return adminDb.batch();
  return ClientFS.writeBatch(_db || (getClientDb() as any));
}

export async function runTransaction<T>(_db: any, updateFunction: (tx: any) => Promise<T>): Promise<T> {
  const adminDb = getAdminDb();
  if (adminDb) {
    return adminDb.runTransaction(async (adminTx) => {
      const wrappedTx = {
        get: async (ref: any) => wrapAdminDocSnap(await adminTx.get(ref)),
        set: (ref: any, data: any, options?: { merge?: boolean }) => {
          if (options?.merge) adminTx.set(ref, data, { merge: true });
          else adminTx.set(ref, data);
          return wrappedTx;
        },
        update: (ref: any, data: any) => {
          adminTx.update(ref, data);
          return wrappedTx;
        },
        delete: (ref: any) => {
          adminTx.delete(ref);
          return wrappedTx;
        },
      };
      return updateFunction(wrappedTx);
    });
  }
  return ClientFS.runTransaction(_db || (getClientDb() as any), updateFunction);
}

export function serverTimestamp(): any {
  const adminDb = getAdminDb();
  if (adminDb) return FieldValue.serverTimestamp();
  return ClientFS.serverTimestamp();
}
