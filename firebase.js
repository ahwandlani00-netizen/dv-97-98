/* ============================================================
   firebase.js - DIGIVAULT Firebase Initialization
   Include FIRST in every page, before page-specific scripts.
   ============================================================ */
if (!window._dvFirebaseReady) {
  window._dvFirebaseReady = true;
  var firebaseConfig = {
    apiKey:            "AIzaSyBnA19oTkxKLfM3FYJMWv7RRZN8bDtRmxg",
    authDomain:        "my-app-dv.firebaseapp.com",
    projectId:         "my-app-dv",
    storageBucket:     "my-app-dv.firebasestorage.app",
    messagingSenderId: "512433107767",
    appId:             "1:512433107767:web:2395274303ec6354ef20b2",
    measurementId:     "G-XSD3F97FS0"
  };
  if (typeof firebase === 'undefined') {
    console.error('[DV] Firebase SDK not loaded.');
  } else {
    if (!firebase.apps || !firebase.apps.length) firebase.initializeApp(firebaseConfig);
    window.DVDB = firebase.firestore();
    window.DVAuth = firebase.auth();
    window.DVStorage = (typeof firebase.storage === 'function') ? firebase.storage() : null;
    window.DVAuth.onAuthStateChanged(function (firebaseUser) {
      if (firebaseUser) {
        window.DVDB.doc('users/' + firebaseUser.uid).get().then(function (snap) {
          if (snap.exists) {
            var data = snap.data();
            data.id = firebaseUser.uid;
            localStorage.setItem('tw_user', JSON.stringify(data));
            if (typeof TW !== 'undefined' && TW.renderNavbar) TW.renderNavbar();
          }
        }).catch(function (err) {
          if (err.code !== 'permission-denied') console.warn('[DV] auth sync:', err.message);
        });
      }
    });
  }
}

(function (global) {
  'use strict';

  if (global.DVPerf) return;

  var IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml']);
  var VIDEO_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/webm', 'video/ogg']);
  var CACHE_PREFIX = 'dv-cache:';
  var DEFAULT_CACHE_AGE = 2 * 60 * 1000;
  var IMAGE_PRESETS = {
    high: { imageQuality: 0.92, thumbQuality: 0.8 },
    balanced: { imageQuality: 0.84, thumbQuality: 0.72 },
    small: { imageQuality: 0.74, thumbQuality: 0.64 }
  };
  var VIDEO_PRESETS = {
    high: { bitrate: 2600000, frameRate: 30 },
    balanced: { bitrate: 1700000, frameRate: 24 },
    small: { bitrate: 1100000, frameRate: 20 }
  };

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    var units = ['B', 'KB', 'MB', 'GB'];
    var value = bytes;
    var unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    return (value >= 10 || unit === 0 ? value.toFixed(0) : value.toFixed(1)) + ' ' + units[unit];
  }

  function sanitizeFileName(name) {
    return String(name || 'file')
      .replace(/[^\w.\-]+/g, '_')
      .replace(/_{2,}/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  function getFileExtension(name) {
    var clean = String(name || '').trim().toLowerCase();
    var dot = clean.lastIndexOf('.');
    return dot === -1 ? '' : clean.slice(dot + 1);
  }

  function extensionFromMime(mimeType) {
    var map = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/gif': 'gif',
      'image/svg+xml': 'svg',
      'video/mp4': 'mp4',
      'video/quicktime': 'mov',
      'video/webm': 'webm',
      'video/ogg': 'ogv'
    };
    return map[(mimeType || '').toLowerCase()] || '';
  }

  function getOutputName(fileName, hash, extension) {
    var base = sanitizeFileName(String(fileName || 'media').replace(/\.[^.]+$/, '')) || 'media';
    return base + '_' + String(hash || '').slice(0, 12) + '.' + extension;
  }

  function clampDimensions(width, height, maxWidth, maxHeight) {
    if (!width || !height) return { width: maxWidth, height: maxHeight };
    var ratio = Math.min(maxWidth / width, maxHeight / height, 1);
    return {
      width: Math.max(1, Math.round(width * ratio)),
      height: Math.max(1, Math.round(height * ratio))
    };
  }

  function bytesToPercent(before, after) {
    if (!before || after >= before) return 0;
    return Math.max(0, Math.round((1 - (after / before)) * 100));
  }

  async function sha256(blob) {
    var buffer = await blob.arrayBuffer();
    var hash = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(hash)).map(function (byte) {
      return byte.toString(16).padStart(2, '0');
    }).join('');
  }

  async function readHeader(file, size) {
    var blob = file.slice(0, size || 32);
    var buffer = await blob.arrayBuffer();
    return new Uint8Array(buffer);
  }

  function uint8ToAscii(view) {
    return Array.from(view || []).map(function (value) {
      return String.fromCharCode(value);
    }).join('');
  }

  async function detectMimeType(file) {
    var header = await readHeader(file, 48);
    if (header.length >= 12) {
      if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return 'image/jpeg';
      if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) return 'image/png';
      if (header[0] === 0x47 && header[1] === 0x49 && header[2] === 0x46 && header[3] === 0x38) return 'image/gif';
      if (uint8ToAscii(header.slice(0, 4)) === 'RIFF' && uint8ToAscii(header.slice(8, 12)) === 'WEBP') return 'image/webp';
      if (uint8ToAscii(header.slice(4, 8)) === 'ftyp') {
        var brand = uint8ToAscii(header.slice(8, 12));
        if (brand === 'qt  ') return 'video/quicktime';
        return 'video/mp4';
      }
      if (header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3) return 'video/webm';
      if (uint8ToAscii(header.slice(0, 4)) === 'OggS') return 'video/ogg';
    }

    if ((file.type || '').toLowerCase() === 'image/svg+xml') {
      var text = await file.slice(0, 512).text();
      if (/<svg[\s>]/i.test(text)) return 'image/svg+xml';
    }

    return (file.type || '').toLowerCase() || '';
  }

  async function validateFile(file, kind) {
    var expectedSet = kind === 'video' ? VIDEO_TYPES : IMAGE_TYPES;
    var detectedType = await detectMimeType(file);
    var declaredType = (file.type || '').toLowerCase();
    var extension = getFileExtension(file.name);
    var expectedExt = extensionFromMime(detectedType || declaredType);
    var finalType = detectedType || declaredType;

    if (!finalType || !expectedSet.has(finalType)) {
      return { ok: false, reason: 'Unsupported ' + kind + ' format.', mimeType: finalType || declaredType };
    }

    if (declaredType && detectedType && declaredType !== detectedType) {
      return { ok: false, reason: 'File contents do not match the selected extension.', mimeType: detectedType };
    }

    if (expectedExt && extension && extension !== expectedExt && !(extension === 'jpeg' && expectedExt === 'jpg')) {
      return { ok: false, reason: 'File extension does not match the media type.', mimeType: finalType };
    }

    return {
      ok: true,
      mimeType: finalType,
      extension: expectedExt || extension || ''
    };
  }

  function readCache(key, maxAge) {
    try {
      var raw = sessionStorage.getItem(CACHE_PREFIX + key);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      var ageLimit = Number.isFinite(maxAge) ? maxAge : DEFAULT_CACHE_AGE;
      if (!parsed || !parsed.savedAt || (Date.now() - parsed.savedAt) > ageLimit) {
        sessionStorage.removeItem(CACHE_PREFIX + key);
        return null;
      }
      return parsed.value;
    } catch (_) {
      return null;
    }
  }

  function writeCache(key, value) {
    try {
      sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify({
        savedAt: Date.now(),
        value: value
      }));
    } catch (_) {}
    return value;
  }

  function clearCache(key) {
    try {
      sessionStorage.removeItem(CACHE_PREFIX + key);
    } catch (_) {}
  }

  function blobFromCanvas(canvas, mimeType, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob);
        else reject(new Error('Canvas export failed.'));
      }, mimeType, quality);
    });
  }

  function loadImageSource(file) {
    return new Promise(function (resolve, reject) {
      var objectUrl = URL.createObjectURL(file);
      var image = new Image();
      image.onload = function () {
        resolve({
          image: image,
          revoke: function () { URL.revokeObjectURL(objectUrl); }
        });
      };
      image.onerror = function () {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Image could not be decoded.'));
      };
      image.src = objectUrl;
    });
  }

  async function optimizeImage(file, options) {
    var presetKey = (options && options.preset) || 'balanced';
    var preset = IMAGE_PRESETS[presetKey] || IMAGE_PRESETS.balanced;
    var validation = await validateFile(file, 'image');
    if (!validation.ok) throw new Error(validation.reason);

    var warnings = [];
    var thumbBlob = null;
    var width = 0;
    var height = 0;
    var outputBlob = file;
    var mimeType = validation.mimeType || file.type || 'image/webp';
    var extension = extensionFromMime(mimeType) || getFileExtension(file.name) || 'webp';

    if (mimeType === 'image/svg+xml') {
      warnings.push('SVG was kept as-is to preserve vector quality.');
    } else {
      var loaded = await loadImageSource(file);
      try {
        width = loaded.image.naturalWidth || 0;
        height = loaded.image.naturalHeight || 0;

        var target = clampDimensions(width, height, 1600, 1600);
        var canvas = document.createElement('canvas');
        canvas.width = target.width;
        canvas.height = target.height;

        var ctx = canvas.getContext('2d', { alpha: true });
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(loaded.image, 0, 0, target.width, target.height);

        if (mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/webp') {
          var qualities = [
            preset.imageQuality,
            Math.max(preset.imageQuality - 0.08, 0.58),
            Math.max(preset.imageQuality - 0.14, 0.5)
          ];
          var smallest = null;
          for (var i = 0; i < qualities.length; i += 1) {
            var candidate = await blobFromCanvas(canvas, 'image/webp', qualities[i]);
            if (!smallest || candidate.size < smallest.size) smallest = candidate;
          }
          outputBlob = smallest || file;
          mimeType = 'image/webp';
          extension = 'webp';
        } else if (mimeType === 'image/gif') {
          warnings.push('GIF animation was kept only in the original file; thumbnail uses the first frame.');
        }

        if (outputBlob === file && (target.width !== width || target.height !== height)) {
          outputBlob = await blobFromCanvas(canvas, mimeType, 0.92);
        }

        var thumbSize = clampDimensions(target.width, target.height, 480, 480);
        var thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = thumbSize.width;
        thumbCanvas.height = thumbSize.height;
        var thumbCtx = thumbCanvas.getContext('2d', { alpha: true });
        thumbCtx.imageSmoothingEnabled = true;
        thumbCtx.imageSmoothingQuality = 'high';
        thumbCtx.drawImage(loaded.image, 0, 0, thumbSize.width, thumbSize.height);
        thumbBlob = await blobFromCanvas(thumbCanvas, 'image/webp', preset.thumbQuality);

        width = target.width;
        height = target.height;
      } finally {
        loaded.revoke();
      }
    }

    var fileHash = await sha256(outputBlob);
    return {
      kind: 'image',
      originalFile: file,
      optimizedBlob: outputBlob,
      thumbnailBlob: thumbBlob,
      mimeType: mimeType,
      extension: extension,
      thumbExtension: thumbBlob ? 'webp' : '',
      width: width,
      height: height,
      duration: 0,
      bytesBefore: file.size,
      bytesAfter: outputBlob.size,
      percentSaved: bytesToPercent(file.size, outputBlob.size),
      hash: fileHash,
      previewUrl: URL.createObjectURL(outputBlob),
      warnings: warnings
    };
  }

  function getVideoMetadata(file) {
    return new Promise(function (resolve, reject) {
      var objectUrl = URL.createObjectURL(file);
      var video = document.createElement('video');
      video.preload = 'metadata';
      video.playsInline = true;
      video.muted = true;
      video.src = objectUrl;
      video.onloadedmetadata = function () {
        resolve({
          width: video.videoWidth || 0,
          height: video.videoHeight || 0,
          duration: Number(video.duration || 0)
        });
        URL.revokeObjectURL(objectUrl);
      };
      video.onerror = function () {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Video metadata could not be read.'));
      };
    });
  }

  async function generateVideoThumbnail(file, width, height, timeInSeconds) {
    var meta = await getVideoMetadata(file);
    var seekTime = Math.min(Math.max(timeInSeconds || 0.1, 0.05), Math.max(meta.duration - 0.05, 0.05));
    return await new Promise(function (resolve, reject) {
      var objectUrl = URL.createObjectURL(file);
      var video = document.createElement('video');
      video.preload = 'auto';
      video.playsInline = true;
      video.muted = true;
      video.src = objectUrl;

      video.onloadeddata = function () {
        try {
          video.currentTime = seekTime;
        } catch (_) {
          captureFrame();
        }
      };

      video.onseeked = captureFrame;
      video.onerror = function () {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Video thumbnail could not be generated.'));
      };

      function captureFrame() {
        var thumbSize = clampDimensions(meta.width || width, meta.height || height, 480, 480);
        var canvas = document.createElement('canvas');
        canvas.width = thumbSize.width;
        canvas.height = thumbSize.height;
        var ctx = canvas.getContext('2d', { alpha: false });
        ctx.drawImage(video, 0, 0, thumbSize.width, thumbSize.height);
        blobFromCanvas(canvas, 'image/webp', 0.7).then(function (blob) {
          URL.revokeObjectURL(objectUrl);
          resolve(blob);
        }).catch(function (error) {
          URL.revokeObjectURL(objectUrl);
          reject(error);
        });
      }
    });
  }

  function pickMp4RecorderType() {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
    var preferred = [
      'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
      'video/mp4;codecs="avc1.4d401f,mp4a.40.2"',
      'video/mp4'
    ];
    for (var i = 0; i < preferred.length; i += 1) {
      if (MediaRecorder.isTypeSupported(preferred[i])) return preferred[i];
    }
    return '';
  }

  function captureStreamFor(video) {
    if (typeof video.captureStream === 'function') return video.captureStream();
    if (typeof video.mozCaptureStream === 'function') return video.mozCaptureStream();
    return null;
  }

  async function transcodeVideoToMp4(file, meta, preset) {
    var recorderType = pickMp4RecorderType();
    if (!recorderType || typeof MediaRecorder === 'undefined') {
      throw new Error('This browser cannot encode MP4 in-browser.');
    }

    var sourceUrl = URL.createObjectURL(file);
    var target = clampDimensions(meta.width, meta.height, 1280, 720);
    var video = document.createElement('video');
    video.src = sourceUrl;
    video.preload = 'auto';
    video.playsInline = true;
    video.muted = true;
    video.volume = 0;

    var canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    var ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    await new Promise(function (resolve, reject) {
      video.onloadeddata = resolve;
      video.onerror = function () { reject(new Error('Video could not be decoded for compression.')); };
    });

    var canvasStream = canvas.captureStream(preset.frameRate);
    var mixedStream = canvasStream;
    var audioContext = null;

    try {
      var sourceStream = captureStreamFor(video);
      if (sourceStream && sourceStream.getAudioTracks().length && global.AudioContext) {
        audioContext = new global.AudioContext();
        var sourceNode = audioContext.createMediaStreamSource(sourceStream);
        var destinationNode = audioContext.createMediaStreamDestination();
        sourceNode.connect(destinationNode);
        mixedStream = new MediaStream(
          canvasStream.getVideoTracks().concat(destinationNode.stream.getAudioTracks())
        );
      }
    } catch (_) {}

    return await new Promise(function (resolve, reject) {
      var chunks = [];
      var rafId = 0;
      var recorder;

      function cleanup() {
        cancelAnimationFrame(rafId);
        canvasStream.getTracks().forEach(function (track) { track.stop(); });
        if (mixedStream !== canvasStream) {
          mixedStream.getTracks().forEach(function (track) { track.stop(); });
        }
        if (audioContext) audioContext.close().catch(function () {});
        video.pause();
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(sourceUrl);
      }

      function drawFrame() {
        if (video.paused || video.ended) return;
        ctx.drawImage(video, 0, 0, target.width, target.height);
        rafId = requestAnimationFrame(drawFrame);
      }

      try {
        recorder = new MediaRecorder(mixedStream, {
          mimeType: recorderType,
          videoBitsPerSecond: preset.bitrate
        });
      } catch (error) {
        cleanup();
        reject(error);
        return;
      }

      recorder.ondataavailable = function (event) {
        if (event.data && event.data.size) chunks.push(event.data);
      };

      recorder.onerror = function () {
        cleanup();
        reject(new Error('Video compression failed.'));
      };

      recorder.onstop = function () {
        var blob = new Blob(chunks, { type: 'video/mp4' });
        cleanup();
        if (!blob.size) {
          reject(new Error('Video compression produced an empty file.'));
          return;
        }
        resolve({
          blob: blob,
          width: target.width,
          height: target.height
        });
      };

      video.onended = function () {
        cancelAnimationFrame(rafId);
        try {
          recorder.stop();
        } catch (error) {
          cleanup();
          reject(error);
        }
      };

      video.play().then(function () {
        recorder.start(300);
        drawFrame();
      }).catch(function (error) {
        cleanup();
        reject(error);
      });
    });
  }

  async function optimizeVideo(file, options) {
    var presetKey = (options && options.preset) || 'balanced';
    var preset = VIDEO_PRESETS[presetKey] || VIDEO_PRESETS.balanced;
    var validation = await validateFile(file, 'video');
    if (!validation.ok) throw new Error(validation.reason);

    var meta = await getVideoMetadata(file);
    if (meta.duration > 60) throw new Error('Please select a video under 60 seconds.');

    var warnings = [];
    var optimizedBlob = file;
    var width = meta.width;
    var height = meta.height;
    var optimizationMode = 'passthrough';

    var needsCompression =
      file.size > (8 * 1024 * 1024) ||
      meta.width > 1280 ||
      meta.height > 720 ||
      validation.mimeType !== 'video/mp4';

    if (needsCompression) {
      try {
        var transcoded = await transcodeVideoToMp4(file, meta, preset);
        if (transcoded.blob.size && transcoded.blob.size < file.size) {
          optimizedBlob = transcoded.blob;
          width = transcoded.width;
          height = transcoded.height;
          optimizationMode = 'transcoded';
        } else {
          warnings.push('The original MP4 was already smaller than the browser-optimized version.');
        }
      } catch (error) {
        warnings.push(error.message || 'This browser kept the original video because MP4 compression was unavailable.');
      }
    }

    var thumbBlob = await generateVideoThumbnail(file, width, height, meta.duration > 1 ? 1 : 0.1);
    var fileHash = await sha256(optimizedBlob);

    return {
      kind: 'video',
      originalFile: file,
      optimizedBlob: optimizedBlob,
      thumbnailBlob: thumbBlob,
      mimeType: optimizedBlob.type || 'video/mp4',
      extension: extensionFromMime(optimizedBlob.type || 'video/mp4') || 'mp4',
      thumbExtension: thumbBlob ? 'webp' : '',
      width: width,
      height: height,
      duration: meta.duration,
      bytesBefore: file.size,
      bytesAfter: optimizedBlob.size,
      percentSaved: bytesToPercent(file.size, optimizedBlob.size),
      hash: fileHash,
      previewUrl: URL.createObjectURL(file),
      warnings: warnings,
      optimizationMode: optimizationMode
    };
  }

  async function uploadBlob(ref, blob, metadata, onProgress) {
    return await new Promise(function (resolve, reject) {
      var uploadTask = ref.put(blob, metadata || {});
      uploadTask.on(
        firebase.storage.TaskEvent.STATE_CHANGED,
        function (snapshot) {
          if (typeof onProgress === 'function') onProgress(snapshot);
        },
        reject,
        async function () {
          try {
            resolve({
              snapshot: uploadTask.snapshot,
              url: await uploadTask.snapshot.ref.getDownloadURL()
            });
          } catch (error) {
            reject(error);
          }
        }
      );
    });
  }

  async function uploadHashedBlob(storageRoot, relativePath, blob, metadata, onProgress) {
    var ref = storageRoot.ref(relativePath);
    try {
      var existingMetadata = await ref.getMetadata();
      return {
        ref: ref,
        url: await ref.getDownloadURL(),
        metadata: existingMetadata,
        uploaded: false
      };
    } catch (error) {
      if (error && error.code && error.code !== 'storage/object-not-found') throw error;
    }

    var uploaded = await uploadBlob(ref, blob, metadata, onProgress);
    return {
      ref: ref,
      url: uploaded.url,
      metadata: uploaded.snapshot.metadata,
      uploaded: true
    };
  }

  function revokePreparedMedia(entry) {
    if (!entry || !entry.previewUrl) return;
    try {
      URL.revokeObjectURL(entry.previewUrl);
    } catch (_) {}
  }

  global.DVPerf = {
    imagePresets: IMAGE_PRESETS,
    videoPresets: VIDEO_PRESETS,
    formatBytes: formatBytes,
    sanitizeFileName: sanitizeFileName,
    extensionFromMime: extensionFromMime,
    getOutputName: getOutputName,
    validateFile: validateFile,
    optimizeImage: optimizeImage,
    optimizeVideo: optimizeVideo,
    uploadBlob: uploadBlob,
    uploadHashedBlob: uploadHashedBlob,
    readCache: readCache,
    writeCache: writeCache,
    clearCache: clearCache,
    sha256: sha256,
    revokePreparedMedia: revokePreparedMedia
  };
})(window);
