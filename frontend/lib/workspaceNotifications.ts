import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  where,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebase";

const LOCAL_NOTIFICATIONS_KEY = "techgarments_local_workspace_notifications";
const LOCAL_NOTIFICATIONS_EVENT = "garmentconnect:local-workspace-notifications-updated";
const LOCAL_NOTIFICATIONS_CHANNEL = "garmentconnect-local-workspace-notifications";

export type WorkspaceNotificationType =
  | "PRODUCTION_REQUEST"
  | "ORDER_REQUEST"
  | "ORDER_CONFIRMED"
  | "QUOTATION"
  | "CERTIFICATE_APPROVED"
  | "CERTIFICATE_REJECTED"
  | "MESSAGE";

export interface WorkspaceNotification {
  id: string;
  actorId: string;
  recipientId: string;
  type: string;
  relatedId: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
}

export type CertificateNotificationDelivery = "realtime" | "same-browser";

function notificationContent(type: WorkspaceNotificationType) {
  switch (type) {
    case "PRODUCTION_REQUEST":
      return {
        title: "New production request",
        body: "A buyer posted a production request that may match your factory.",
      };
    case "ORDER_REQUEST":
      return {
        title: "New order request",
        body: "A buyer sent an order request for one of your quotations.",
      };
    case "ORDER_CONFIRMED":
      return {
        title: "Order confirmed",
        body: "Your factory partner confirmed the order request.",
      };
    case "QUOTATION":
      return {
        title: "New factory quotation",
        body: "A factory sent a quotation for your production request.",
      };
    case "CERTIFICATE_APPROVED":
      return {
        title: "Verification document approved",
        body: "An administrator approved your verification document. Open Verification Documents to view its status.",
      };
    case "CERTIFICATE_REJECTED":
      return {
        title: "Verification document rejected",
        body: "An administrator rejected your verification document. Open Verification Documents to review the feedback.",
      };
    case "MESSAGE":
      return {
        title: "New message",
        body: "Your factory partner sent you a message.",
      };
  }
}

function notificationDocument(
  recipientId: string,
  type: WorkspaceNotificationType,
  relatedId: string,
) {
  const actorId = auth.currentUser?.uid;
  if (!actorId) throw new Error("Sign in to send a workspace notification.");
  if (!recipientId || !relatedId || recipientId === actorId) return null;

  const content = notificationContent(type);
  return {
    id: `${type}_${encodeURIComponent(recipientId)}_${encodeURIComponent(relatedId)}`,
    actorId,
    recipientId,
    type,
    relatedId,
    ...content,
    read: false,
    createdAt: new Date().toISOString(),
  } satisfies WorkspaceNotification;
}

export async function notifyWorkspaceUser(
  recipientId: string,
  type: WorkspaceNotificationType,
  relatedId: string,
): Promise<void> {
  const notification = notificationDocument(recipientId, type, relatedId);
  if (!notification) return;

  const batch = writeBatch(db);
  batch.set(doc(db, "notifications", notification.id), notification);
  await batch.commit();
}

export async function notifyWorkspaceUsers(
  recipientIds: string[],
  type: WorkspaceNotificationType,
  relatedId: string,
): Promise<void> {
  const uniqueIds = [...new Set(recipientIds)].filter((id) => id !== auth.currentUser?.uid);
  for (let offset = 0; offset < uniqueIds.length; offset += 15) {
    const batch = writeBatch(db);
    for (const recipientId of uniqueIds.slice(offset, offset + 15)) {
      const notification = notificationDocument(recipientId, type, relatedId);
      if (notification) batch.set(doc(db, "notifications", notification.id), notification);
    }
    await batch.commit();
  }
}

export async function notifyFactoriesOfProductionRequest(relatedId: string): Promise<void> {
  const factories = await getDocs(query(
    collection(db, "users"),
    where("role", "==", "FACTORY"),
  ));
  await notifyWorkspaceUsers(
    factories.docs.map((factory) => factory.id),
    "PRODUCTION_REQUEST",
    relatedId,
  );
}

function readLocalNotifications(): WorkspaceNotification[] {
  const raw = window.localStorage.getItem(LOCAL_NOTIFICATIONS_KEY);
  if (!raw) return [];

  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("Local workspace notifications are malformed.");
  return parsed as WorkspaceNotification[];
}

function emitLocalNotificationsUpdated(): void {
  window.dispatchEvent(new Event(LOCAL_NOTIFICATIONS_EVENT));
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(LOCAL_NOTIFICATIONS_CHANNEL);
    channel.postMessage("updated");
    channel.close();
  }
}

function saveLocalCertificateNotification(
  factoryEmail: string,
  certificateId: string,
  type: "CERTIFICATE_APPROVED" | "CERTIFICATE_REJECTED",
): void {
  const content = notificationContent(type);
  const notification: WorkspaceNotification = {
    id: `local:${type}:${encodeURIComponent(factoryEmail)}:${encodeURIComponent(certificateId)}`,
    actorId: auth.currentUser?.uid || "admin",
    recipientId: factoryEmail,
    type,
    relatedId: certificateId,
    ...content,
    read: false,
    createdAt: new Date().toISOString(),
  };
  const notifications = readLocalNotifications().filter((item) => item.id !== notification.id);
  notifications.unshift(notification);
  window.localStorage.setItem(LOCAL_NOTIFICATIONS_KEY, JSON.stringify(notifications.slice(0, 1000)));
  emitLocalNotificationsUpdated();
}

export function subscribeToLocalWorkspaceNotifications(
  factoryEmail: string,
  onUpdate: (notifications: WorkspaceNotification[]) => void,
): () => void {
  if (typeof window === "undefined" || !factoryEmail.trim()) return () => {};
  const cleanEmail = factoryEmail.trim().toLowerCase();
  const refresh = () => {
    try {
      const localNotifications = readLocalNotifications()
        .filter((notification) => notification.recipientId.toLowerCase() === cleanEmail)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .slice(0, 25);
      onUpdate(localNotifications);
    } catch (error) {
      console.error("[Notifications] Could not load same-browser notifications:", error);
    }
  };
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key === LOCAL_NOTIFICATIONS_KEY) refresh();
  };
  const channel = typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel(LOCAL_NOTIFICATIONS_CHANNEL)
    : null;

  window.addEventListener("storage", onStorage);
  window.addEventListener(LOCAL_NOTIFICATIONS_EVENT, refresh);
  if (channel) channel.onmessage = refresh;
  refresh();

  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(LOCAL_NOTIFICATIONS_EVENT, refresh);
    channel?.close();
  };
}

export async function notifyFactoryCertificateReview(
  factoryEmail: string,
  certificateId: string,
  reviewStatus: "Verified" | "Rejected",
): Promise<CertificateNotificationDelivery> {
  const cleanEmail = factoryEmail.trim().toLowerCase();
  if (!cleanEmail) throw new Error("The rejected certificate has no factory email.");

  const notificationType = reviewStatus === "Verified"
    ? "CERTIFICATE_APPROVED"
    : "CERTIFICATE_REJECTED";
  try {
    const factories = await getDocs(query(
      collection(db, "users"),
      where("role", "==", "FACTORY"),
    ));
    const factory = factories.docs.find((factoryDocument) => {
      const email = factoryDocument.data().email;
      return typeof email === "string" && email.trim().toLowerCase() === cleanEmail;
    });
    if (!factory) throw new Error("No Firebase factory account matches the verification document.");

    await notifyWorkspaceUser(factory.id, notificationType, certificateId);
    return "realtime";
  } catch (error) {
    console.warn("[Notifications] Firestore certificate notification failed; saving a same-browser notification:", error);
    try {
      if (typeof window === "undefined") throw new Error("Same-browser notifications are unavailable.");
      saveLocalCertificateNotification(cleanEmail, certificateId, notificationType);
      return "same-browser";
    } catch (localError) {
      console.error("[Notifications] Could not save a same-browser certificate notification:", localError);
      throw new Error("The factory could not be notified through Firestore or this browser.");
    }
  }
}

export function subscribeToWorkspaceNotifications(
  recipientId: string,
  onUpdate: (notifications: WorkspaceNotification[]) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  const notificationsQuery = query(
    collection(db, "notifications"),
    where("recipientId", "==", recipientId),
  );
  return onSnapshot(
    notificationsQuery,
    (snapshot) => {
      const recentNotifications = snapshot.docs
        .map((notification) => ({
          ...notification.data(),
          id: notification.id,
        }) as WorkspaceNotification)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .slice(0, 25);
      onUpdate(recentNotifications);
    },
    onError,
  );
}

export async function markWorkspaceNotificationsRead(
  notifications: WorkspaceNotification[],
): Promise<void> {
  const localUnread = notifications.filter(
    (notification) => !notification.read && notification.id.startsWith("local:"),
  );
  if (localUnread.length > 0) {
    const localIds = new Set(localUnread.map((notification) => notification.id));
    const localNotifications = readLocalNotifications().map((notification) =>
      localIds.has(notification.id)
        ? { ...notification, read: true, readAt: new Date().toISOString() }
        : notification,
    );
    window.localStorage.setItem(LOCAL_NOTIFICATIONS_KEY, JSON.stringify(localNotifications));
    emitLocalNotificationsUpdated();
  }

  const unread = notifications.filter((notification) => !notification.read);
  const remoteUnread = unread.filter((notification) => !notification.id.startsWith("local:"));
  for (let offset = 0; offset < remoteUnread.length; offset += 400) {
    const batch = writeBatch(db);
    for (const notification of remoteUnread.slice(offset, offset + 400)) {
      batch.update(doc(db, "notifications", notification.id), {
        read: true,
        readAt: new Date().toISOString(),
      });
    }
    await batch.commit();
  }
}
