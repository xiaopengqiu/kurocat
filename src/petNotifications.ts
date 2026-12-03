export function showPetNotification(element: HTMLElement): void {
  if (!element.classList.contains('hidden')) return;
  element.parentElement?.prepend(element);
  element.classList.remove('hidden');
}

/** Keep download progress out of the shrinkable message, including at the smallest pet size. */
export function setUpdateNotificationText(element: HTMLElement, text: string, percent?: number | null): void {
  const message = element.ownerDocument.createElement('span');
  message.className = 'update-toast-message';
  message.textContent = text.replace(/^[⏳⚠✨✓]\uFE0F?\s*/u, '');
  if (typeof percent === 'number' && Number.isFinite(percent)) {
    const progress = element.ownerDocument.createElement('span');
    progress.className = 'update-toast-progress';
    progress.textContent = `${Math.round(Math.max(0, Math.min(100, percent)))}%`;
    element.replaceChildren(message, progress);
    element.title = `${message.textContent} ${progress.textContent}`;
  } else {
    element.replaceChildren(message);
    element.title = message.textContent;
  }
}
