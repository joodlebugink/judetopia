// The menu: a sleepy eye that wakes up and drops down the page list.
// Hover (mouse), tap, or press Enter/Space/arrow down to open it.
(() => {
  const menu = document.querySelector('.menu');
  if (!menu) return;
  const btn = menu.querySelector('.menu-btn');
  const list = menu.querySelector('.site-nav');
  const links = [...list.querySelectorAll('a')];
  const isOpen = () => menu.classList.contains('open');
  let pinned = false; // a click keeps it open; a hover alone closes when the mouse leaves
  let leaving;

  const set = open => {
    clearTimeout(leaving);
    if (!open) pinned = false;
    if (open === isOpen()) return;
    if (open) {
      // drop down if there's room on the screen, otherwise pop up
      const b = btn.getBoundingClientRect();
      const need = list.offsetHeight + 18;
      menu.classList.toggle('up', innerHeight - b.bottom < need && b.top > need);
    }
    menu.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
  };

  // a touch also fires these, so only react to a real mouse
  menu.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') set(true); });
  menu.addEventListener('pointerleave', e => {
    if (e.pointerType !== 'mouse' || pinned) return;
    clearTimeout(leaving);
    leaving = setTimeout(() => set(false), 260); // forgiving if the mouse slips off for a moment
  });
  btn.addEventListener('click', () => {
    if (isOpen() && !pinned && menu.matches(':hover') && matchMedia('(hover: hover)').matches) {
      pinned = true; // the hover already opened it, so the first click keeps it open
      return;
    }
    const open = !isOpen();
    set(open);
    pinned = open;
  });

  document.addEventListener('pointerdown', e => { if (!menu.contains(e.target)) set(false); });
  menu.addEventListener('focusout', e => { if (e.relatedTarget && !menu.contains(e.relatedTarget)) set(false); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !isOpen()) return;
    const inside = menu.contains(document.activeElement);
    set(false);
    if (inside) btn.focus();
  });
  menu.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const at = links.indexOf(document.activeElement);
    const step = e.key === 'ArrowDown' ? 1 : -1;
    if (!isOpen()) { set(true); pinned = true; }
    links[at < 0 ? (step > 0 ? 0 : links.length - 1) : (at + step + links.length) % links.length].focus();
  });
  // coming back with the browser's back button: start closed
  addEventListener('pageshow', () => set(false));
})();
