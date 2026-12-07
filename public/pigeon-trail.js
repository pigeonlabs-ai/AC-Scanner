// Ported from the Pigeon Labs landing page cursor trail.
(() => {
  const layer = document.querySelector('.pigeon-trail');
  const track = layer?.querySelector('.pigeon-trail-track');
  const screen = layer?.querySelector('.pigeon-trail-touch');
  if (!track || !screen || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const stride = 26;
  const maxJump = 600;
  const maxPrints = 60;
  const overNav = target => target instanceof Element && target.closest('.topbar') !== null;

  function createWalker(host, fadeMs) {
    let last = null;
    let leftFoot = true;

    function dropPrint(x, y, angle) {
      const side = leftFoot ? 1 : -1;
      const print = document.createElement('span');
      print.className = `pigeon-print ${leftFoot ? 'is-left' : 'is-right'}`;
      print.style.left = `${x + Math.sin(angle) * 5 * side}px`;
      print.style.top = `${y - Math.cos(angle) * 5 * side}px`;
      print.style.transform = `translate(-50%, -50%) rotate(${angle + Math.PI / 2}rad)`;
      host.append(print);
      while (host.childElementCount > maxPrints) host.firstElementChild.remove();
      print.animate([{ opacity: 0.55 }, { opacity: 0 }], {
        duration: fadeMs, easing: 'ease-in', fill: 'forwards'
      }).onfinish = () => print.remove();
      leftFoot = !leftFoot;
    }

    return {
      reset() { last = null; },
      walkTo(x, y) {
        if (!last) { last = { x, y }; return; }
        let distance = Math.hypot(x - last.x, y - last.y);
        if (distance > maxJump) { last = { x, y }; return; }
        const angle = Math.atan2(y - last.y, x - last.x);
        while (distance >= stride) {
          last = { x: last.x + Math.cos(angle) * stride, y: last.y + Math.sin(angle) * stride };
          dropPrint(last.x, last.y, angle);
          distance -= stride;
        }
      }
    };
  }

  const mouseWalker = createWalker(track, 1400);
  const touchWalker = createWalker(screen, 900);
  let pointer = null;
  const follow = () => { track.style.transform = `translate(${-window.scrollX}px, ${-window.scrollY}px)`; };
  const walkMouse = () => {
    if (pointer) mouseWalker.walkTo(pointer.x + window.scrollX, pointer.y + window.scrollY);
  };

  if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    window.addEventListener('pointermove', event => {
      if (event.pointerType !== 'mouse') return;
      if (overNav(event.target)) { pointer = null; mouseWalker.reset(); return; }
      pointer = { x: event.clientX, y: event.clientY };
      walkMouse();
    }, { passive: true });
    window.addEventListener('scroll', () => { follow(); walkMouse(); }, { passive: true });
  }

  function walkTouch(event) {
    const touch = event.touches[0];
    if (!touch) return;
    if (overNav(document.elementFromPoint(touch.clientX, touch.clientY))) {
      touchWalker.reset(); return;
    }
    touchWalker.walkTo(touch.clientX, touch.clientY);
  }
  window.addEventListener('touchstart', event => { touchWalker.reset(); walkTouch(event); }, { passive: true });
  window.addEventListener('touchmove', walkTouch, { passive: true });
  follow();
})();
