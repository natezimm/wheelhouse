/**
 * Waits until nothing on the page is moving: panels have finished arriving (styles.css, Motion) and a
 * view switched to has finished fading in. Angular starts an arrival on the next frame, so this waits
 * for that frame first. Endless animations, such as an event's "starting soon" ring, are left running.
 */
export const settle = (page) =>
  page.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const finite = document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity);
    await Promise.all(finite.map((a) => a.finished.catch(() => undefined)));
  });
