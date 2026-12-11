export type BrowserNotificationPermission =
  | NotificationPermission
  | "unsupported";

interface ShowBrowserNotificationOptions {
  title: string;
  body?: string;
  tag?: string;
  force?: boolean;
}

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (
    typeof window === "undefined" ||
    !("Notification" in window) ||
    typeof window.Notification === "undefined"
  ) {
    return "unsupported";
  }

  return window.Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (
    typeof window === "undefined" ||
    !("Notification" in window) ||
    typeof window.Notification === "undefined"
  ) {
    return "unsupported";
  }

  return window.Notification.requestPermission();
}

export function shouldShowBrowserNotification(): boolean {
  if (typeof document === "undefined") return true;

  if (document.hidden) return true;
  if (typeof document.hasFocus === "function") {
    return !document.hasFocus();
  }

  return false;
}

export function showBrowserNotification({
  title,
  body,
  tag,
  force = false,
}: ShowBrowserNotificationOptions): boolean {
  if (getBrowserNotificationPermission() !== "granted") return false;
  if (!force && !shouldShowBrowserNotification()) return false;

  const options: NotificationOptions = {
    body,
    tag,
    icon: "/icons/icon-192.svg",
  };

  try {
    const notification = new window.Notification(title, options);

    notification.onclick = () => {
      window.focus();
      notification.close();
    };

    window.setTimeout(() => notification.close(), 10_000);
    return true;
  } catch {
    // Android Chrome / PWA forbids `new Notification(...)` and requires
    // ServiceWorkerRegistration.showNotification() instead.
    if (
      typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      navigator.serviceWorker
    ) {
      void navigator.serviceWorker.ready
        .then((reg) => reg.showNotification(title, options))
        .catch(() => {});
      return true;
    }
    return false;
  }
}
