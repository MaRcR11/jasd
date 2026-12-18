'use strict';

// Holds a power save blocker while downloads run, so the PC does not sleep halfway through a
// long queue. It is let go a little after the last download, since a queue often starts the
// next one right away.
function createKeepAwake(blocker, isEnabled, { releaseDelay = 10000 } = {}) {
  let id = null;
  let timer = null;

  const release = () => {
    timer = null;
    if (id !== null) {
      blocker.stop(id);
      id = null;
    }
  };

  return function update(busy) {
    const want = busy && isEnabled();
    if (want) {
      clearTimeout(timer);
      timer = null;
      if (id === null) id = blocker.start('prevent-app-suspension');
      return;
    }
    if (id === null) return;
    clearTimeout(timer);
    if (busy) release();
    else timer = setTimeout(release, releaseDelay);
  };
}

module.exports = { createKeepAwake };
