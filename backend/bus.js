const channels = new Map();

function subscribe(channel, listener) {
  let listeners = channels.get(channel);
  if (!listeners) {
    listeners = new Set();
    channels.set(channel, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) channels.delete(channel);
  };
}

function publish(channel, payload = {}) {
  const listeners = channels.get(channel);
  if (!listeners) return;
  for (const listener of listeners) {
    try {
      listener(payload);
    } catch (error) {
      console.error(`[bus] listener failed on ${channel}:`, error.message);
    }
  }
}

module.exports = { subscribe, publish };
