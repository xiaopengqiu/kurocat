export function showPetNotification(element: HTMLElement): void {
  if (!element.classList.contains('hidden')) return;
  element.parentElement?.prepend(element);
  element.classList.remove('hidden');
}

/** Reserve stack space independently of its position, then anchor it above the ears. */
export function observePetNotificationSpace(stack: HTMLElement, resizePet: () => void,
  getHeadAnchor?: () => { x: number; y: number } | null,
  onPosition?: () => void,
): () => void {
  const root = stack.ownerDocument.documentElement;
  let previous = 14;
  let heightKey = -1;
  let fitSteps = 0;
  let fitting = true;
  let lastTarget: { x: number; y: number } | null = null;
  const setInset = (inset: number) => {
    if (inset === previous) return;
    previous = inset;
    root.style.setProperty('--pet-notification-inset', `${inset}px`);
    resizePet();
  };
  const position = () => {
    if (!getHeadAnchor || !stack.getBoundingClientRect().height) return;
    const anchor = getHeadAnchor();
    if (!anchor || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) {
      lastTarget = null;
      stack.style.transition = 'none';
      stack.style.removeProperty('left');
      stack.style.removeProperty('top');
      onPosition?.();
      return;
    }
    const { width, height } = stack.getBoundingClientRect();
    // Most scenes have enough transparent space above the ears. Only shrink as a fallback.
    const deficit = height + 10 - anchor.y;
    if (fitting && !root.classList.contains('win7-ulw-mode')) {
      if (deficit > 3 && fitSteps++ < 6) {
        setInset(Math.min(Math.max(14, window.innerHeight - 70), previous + Math.ceil(deficit * 1.6)));
      } else fitting = false;
    }
    const x = Math.max(width / 2, Math.min(window.innerWidth - width / 2, anchor.x));
    const y = Math.max(0, anchor.y - height - 10);
    // Hold the anchor through breathing/small turns, then ease to a materially different pose.
    if (lastTarget && Math.hypot(lastTarget.x - x, lastTarget.y - y) < 6) { onPosition?.(); return; }
    const initial = !lastTarget;
    lastTarget = { x, y };
    const clipped = stack.getBoundingClientRect().left < 0 || stack.getBoundingClientRect().right > window.innerWidth;
    stack.style.transition = clipped || initial || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'none' : 'left 240ms ease-out, top 240ms ease-out';
    for (const [property, value] of [['left', x], ['top', y]] as const) {
      const previous = parseFloat(stack.style[property]);
      if (!Number.isFinite(previous) || Math.abs(previous - value) >= 2) stack.style[property] = `${Math.round(value)}px`;
    }
    onPosition?.();
  };
  const sync = () => {
    // Legacy ULW renders a full-window native bitmap and does not use CSS canvas offsets.
    const legacy = root.classList.contains('win7-ulw-mode');
    const height = Math.ceil(stack.getBoundingClientRect().height);
    if (height !== heightKey) {
      heightKey = height;
      lastTarget = null;
      fitSteps = 0;
      fitting = true;
      // Unanchored/legacy surfaces retain the existing compact fallback.
      setInset(getHeadAnchor || legacy ? 14 : height > 27 ? Math.min(window.innerHeight - 1, height + 8) : 14);
    }
    position();
  };
  const observer = new ResizeObserver(sync);
  observer.observe(stack);
  const viewportResize = () => { heightKey = -1; sync(); };
  window.addEventListener('resize', viewportResize);
  window.addEventListener('pet-renderer-change', viewportResize);
  const priority = () => {
    for (const child of Array.from(stack.children) as HTMLElement[]) {
      const tone = child.dataset.tone;
      child.style.order = tone === 'waiting' || tone === 'error' || tone === 'tool-error' ? '3'
        : child.id === 'update-toast' ? '2' : '1';
    }
    sync();
  };
  const changes = new MutationObserver(priority);
  changes.observe(stack, { attributes: true, subtree: true, childList: true, attributeFilter: ['class', 'data-tone'] });
  priority();
  sync();
  const timer = getHeadAnchor ? window.setInterval(position, 150) : null;
  return () => {
    observer.disconnect();
    if (timer !== null) window.clearInterval(timer);
    stack.style.removeProperty('left');
    stack.style.removeProperty('top');
    window.removeEventListener('resize', viewportResize);
    window.removeEventListener('pet-renderer-change', viewportResize);
    changes.disconnect();
    root.style.removeProperty('--pet-notification-inset');
  };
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

/** Details use a separate overlay and never change the pet or notification stack geometry. */
export function bindNotificationDetails(bubble: HTMLElement, onHover: (active: boolean) => void) {
  const details = bubble.ownerDocument.createElement('div');
  details.className = 'pet-notification-details';
  details.setAttribute('role', 'tooltip');
  details.hidden = true;
  bubble.ownerDocument.body.appendChild(details);
  let hovered = false;
  let point: { x: number; y: number } | null = null;
  const update = () => {
    const rect = bubble.getBoundingClientRect();
    const over = Boolean(point && !bubble.classList.contains('hidden') && point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom);
    if (over !== hovered) { hovered = over; onHover(over); }
    details.hidden = !over;
    if (!over) return;
    details.textContent = bubble.dataset.details || bubble.title;
    details.style.left = '8px';
    const height = details.getBoundingClientRect().height;
    details.style.top = `${Math.max(0, rect.top - height - 6)}px`;
  };
  const changed = new MutationObserver(update);
  changed.observe(bubble, { attributes: true, attributeFilter: ['class', 'data-details'] });
  const move = (event: PointerEvent) => { point = { x: event.clientX, y: event.clientY }; update(); };
  const leave = () => { point = null; update(); };
  window.addEventListener('pointermove', move);
  window.addEventListener('blur', leave);
  return {
    refresh: update,
    pointer(x: number, y: number) { point = { x, y }; update(); },
    dispose() { changed.disconnect(); details.remove(); window.removeEventListener('pointermove', move); window.removeEventListener('blur', leave); },
  };
}
