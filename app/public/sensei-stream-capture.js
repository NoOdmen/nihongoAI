const processorName = 'sensei-stream-capture';
const workletUrl = '/sensei-stream-worklet.js';
const requestedRate = 16000;
const maximumChunkBytes = 16000;
const flushTimeoutMs = 1500;

function contextConstructor() {
  return globalThis.AudioContext ?? globalThis.webkitAudioContext;
}

export function supportsSenseiStreamCapture() {
  return typeof globalThis.navigator?.mediaDevices?.getUserMedia === 'function' &&
    typeof contextConstructor() === 'function' && typeof globalThis.AudioWorkletNode === 'function';
}

function abortError() {
  return new DOMException('Запись отменена.', 'AbortError');
}

function stopTracks(stream) {
  for (const track of stream.getTracks()) track.stop();
}

function closeContext(context) {
  return context && context.state !== 'closed' ? context.close().catch(() => {}) : Promise.resolve();
}

export async function openSenseiStreamCapture({ signal, audioConstraints, onChunk, onError = () => {} }) {
  if (signal?.aborted) throw abortError();
  if (!supportsSenseiStreamCapture()) throw new Error('Потоковая запись недоступна.');
  if (typeof onChunk !== 'function' || typeof onError !== 'function') {
    throw new TypeError('Нужны обработчики записи.');
  }

  let state = 'opening';
  let context;
  let resumed;
  let preferredRate = true;
  let stream;
  let source;
  let node;
  let mute;
  let stopped;
  let rejectOpening;
  const openingCanceled = new Promise((_, reject) => { rejectOpening = reject; });
  // Cleanup can run before the first awaited browser operation is started.
  void openingCanceled.catch(() => {});
  const duringOpening = promise => Promise.race([promise, openingCanceled]);

  function releaseInput() {
    source?.disconnect();
    source = undefined;
    if (!stream) return;
    for (const track of stream.getAudioTracks()) track.removeEventListener('ended', inputEnded);
    stopTracks(stream);
    stream = undefined;
  }

  function finish(error) {
    if (state === 'closed') return;
    if (state === 'opening') rejectOpening(error);
    state = 'closed';
    signal?.removeEventListener('abort', close);
    releaseInput();
    if (node) {
      node.removeEventListener('processorerror', processorFailed);
      node.port.onmessage = null;
      node.port.close();
      node.disconnect();
    }
    mute?.disconnect();
    const released = closeContext(context);
    if (stopped) {
      clearTimeout(stopped.timeout);
      void released.then(() => {
        if (error) stopped.reject(error);
        else stopped.resolve();
      });
    }
  }

  function close() {
    finish(abortError());
  }

  function fail(error) {
    if (state !== 'recording' && state !== 'stopping') return;
    finish(error);
    onError(error);
  }

  function inputEnded() {
    fail(new Error('Микрофон отключён.'));
  }

  function processorFailed() {
    fail(new Error('Сбой обработки звука.'));
  }

  function receive({ data }) {
    if (state !== 'recording' && state !== 'stopping') return;
    if (data?.type === 'flushed' && state === 'stopping') finish();
    if (data?.type !== 'chunk') return;
    const { bytes } = data;
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0 || bytes.byteLength > maximumChunkBytes ||
        bytes.byteLength % 2 !== 0) {
      fail(new Error('Получен некорректный блок звука.'));
      return;
    }
    try {
      onChunk(bytes);
    } catch (error) {
      fail(error);
    }
  }

  function stop() {
    if (stopped) return stopped.promise;
    if (state !== 'recording') return Promise.reject(abortError());
    state = 'stopping';
    const promise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => fail(new Error('Не удалось завершить обработку звука.')), flushTimeoutMs);
      stopped = { resolve, reject, timeout };
    });
    stopped.promise = promise;
    releaseInput();
    try {
      node.port.postMessage({ type: 'flush' });
    } catch (error) {
      fail(error);
    }
    return promise;
  }

  function openContext(options) {
    context = new (contextConstructor())(options);
    resumed = context.resume();
    // Permission may be declined or canceled before the context has resumed.
    void resumed.catch(() => {});
  }

  signal?.addEventListener('abort', close, { once: true });
  try {
    try {
      openContext({ sampleRate: requestedRate });
    } catch (error) {
      if (error.name !== 'NotSupportedError' && !(error instanceof TypeError)) throw error;
      preferredRate = false;
      void closeContext(context);
      openContext();
    }
    const permission = navigator.mediaDevices.getUserMedia({
      audio: audioConstraints ?? { channelCount: { ideal: 1 }, echoCancellation: true },
      video: false,
    }).then(opened => {
      if (state === 'closed') stopTracks(opened);
      else stream = opened;
    });
    await duringOpening(permission);
    if (state === 'closed') throw abortError();

    try {
      source = context.createMediaStreamSource(stream);
    } catch (error) {
      if (!preferredRate || error.name !== 'NotSupportedError') throw error;
      // Some engines accept the requested context rate but reject a device at another rate.
      void closeContext(context);
      openContext();
      source = context.createMediaStreamSource(stream);
    }
    await duringOpening(Promise.all([resumed, context.audioWorklet.addModule(workletUrl)]));
    if (state === 'closed') throw abortError();
    const tracks = stream.getAudioTracks();
    if (!tracks.some(track => track.readyState === 'live')) throw new Error('Микрофон недоступен.');
    for (const track of tracks) track.addEventListener('ended', inputEnded);

    node = new AudioWorkletNode(context, processorName, { outputChannelCount: [1] });
    node.port.onmessage = receive;
    node.addEventListener('processorerror', processorFailed);
    mute = context.createGain();
    mute.gain.value = 0;
    source.connect(node);
    node.connect(mute);
    mute.connect(context.destination);
    state = 'recording';
    return { stop, close };
  } catch (error) {
    finish(error);
    throw error;
  }
}
