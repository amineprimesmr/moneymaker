// Heure du dernier changement des chiffres d'une personne. Une vente la met à jour AVANT de réveiller les widgets :
// une réponse gardée en mémoire avant cette heure n'est plus servie (voir widgetCache.ts).
import { db } from "./store";

const ref = (uid: string) => db.doc(`users/${uid}/state/data`); // sous users/{uid} : effacé avec le compte

export const markChanged = (uids: string[], at = Date.now()) =>
  Promise.all([...new Set(uids)].map(uid => ref(uid).set({ changedAt: at }, { merge: true })));

export const changedAt = async (uid: string | undefined): Promise<number> =>
  uid ? Number((await ref(uid).get().catch(() => null))?.get("changedAt") ?? 0) : 0;
