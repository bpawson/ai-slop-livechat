// Sending a video's parts (src/tool/upload.js), with the media functions doubled so the order and batching of
// requests is checked without a browser: regular frames first in batches, then the sound, then the optional
// extra frames from the loud moments (which may fail without failing the job), like v1 app.js runNew. Plus the
// createJob body, and the QR code Easy setup draws (the same matrix as v1's encoder).
import { describe, it, expect } from 'vitest';
import { uploadParts, jobBody } from '../../src/tool/upload.js';
import { qrMatrix } from '../../src/tool/setup/qr.js';
import { V1 } from './helpers.js';

const blob = (n = 1000) => new Blob([new Uint8Array(n)], { type: 'image/jpeg' });
function plan(nFrames, nSeg = 1) {
  return { id: 'j1', upload: { max_request_bytes: 10e6,
    frames: { timestamps: Array.from({ length: nFrames }, (_, i) => i * 4 + 2), width: 512, max_frame_bytes: 400e3 },
    audio: { required: nSeg > 0, format: 'wav', segments: Array.from({ length: nSeg }, (_, i) => ({ seg: i, start: i * 240, duration: 240 })) } } };
}
function doubles({ extras = 0, failExtras = false } = {}) {
  const log = [];
  const api = {
    uploadFrames: async (_id, fs) => { log.push(['frames', fs.length, fs.some((f) => f.t % 1) ? 'extra' : 'regular']); if (failExtras && fs.some((f) => f.t % 1)) throw new Error('413'); return {}; },
    uploadAudio: async (_id, seg) => { log.push(['audio', seg]); return {}; },
  };
  const media = {
    adaptiveTimes: async (_f, _p, fr) => ({ times: [...fr.timestamps, ...Array.from({ length: extras }, (_, i) => i * 4 + 2.5)] }),
    async *frames(_f, times) { for (const t of times) yield { t, blob: blob() }; },
    async *audioSegments(_f, segs) { for (const s of segs) yield { seg: s.seg, blob: new Blob([new Uint8Array(500)]) }; },
  };
  return { log, api, media };
}

describe('uploadParts', () => {
  it('sends regular frames in batches of 40, then the sound, then the extras', async () => {
    const { log, api, media } = doubles({ extras: 5 });
    const shown = { frames: 0, sent: [] };
    const r = await uploadParts({ api, media, file: blob(), job: plan(90, 2), probe: { audioPath: 'wav' }, duration: 360, listen: true,
      show: { frame: () => { shown.frames++; }, sending: (s, t) => shown.sent.push([s, t]) } });
    expect(r).toEqual({ frames: 90, extras: 5, audio: 2 });
    expect(log.filter((x) => x[0] === 'frames' && x[2] === 'regular').map((x) => x[1])).toEqual([40, 40, 10]);
    const firstExtra = log.findIndex((x) => x[2] === 'extra'), lastAudio = log.map((x) => x[0]).lastIndexOf('audio');
    expect(firstExtra).toBeGreaterThan(lastAudio);
    expect(shown.frames).toBe(95);
    expect(shown.sent.at(-1)).toEqual([97, 97]);
  });
  it('sends no sound when listening is off', async () => {
    const { log, api, media } = doubles();
    const r = await uploadParts({ api, media, file: blob(), job: plan(10, 1), probe: {}, duration: 40, listen: false });
    expect(r.audio).toBe(0);
    expect(log.some((x) => x[0] === 'audio')).toBe(false);
  });
  it("lets the extras fail without failing the upload, but not the regular frames", async () => {
    const ok = doubles({ extras: 3, failExtras: true });
    await expect(uploadParts({ api: ok.api, media: ok.media, file: blob(), job: plan(5, 0), probe: {}, duration: 20, listen: true })).resolves.toMatchObject({ extras: 3 });
    const bad = doubles();
    bad.api.uploadFrames = async () => { throw new Error('nope'); };
    await expect(uploadParts({ api: bad.api, media: bad.media, file: blob(), job: plan(5, 0), probe: {}, duration: 20, listen: true })).rejects.toThrow('nope');
  });
  it('refuses a piece of sound bigger than a request may be', async () => {
    const { api, media } = doubles();
    media.audioSegments = async function* () { yield { seg: 0, blob: new Blob([new Uint8Array(11e6)]) }; };
    await expect(uploadParts({ api, media, file: blob(), job: plan(2, 1), probe: {}, duration: 8, listen: true })).rejects.toThrow(/too big/);
  });
});

describe('jobBody', () => {
  const base = { duration: 45.12345, width: 960, height: 540, name: 'my clip.final.mp4', probe: { hasAudio: true, audioFormat: 'wav' },
    analysis: { interval: 4, context: '  Fortnite  ', listen: true }, settings: { chat: { humor: 0.5 } }, real: { source: 'unused' } };
  it('describes the video and the crowd', () => {
    expect(jobBody({ ...base, style: { name: 'brainrot', custom_id: null } })).toEqual({
      duration_s: 45.123, interval: 4, context: 'Fortnite', settings: { chat: { humor: 0.5 } }, has_audio: true, audio_format: 'wav',
      width: 960, height: 540, title: 'my clip.final', real: { source: 'unused' }, style: 'brainrot' });
  });
  it('says no sound when it should not listen, and names your own crowd by id', () => {
    const b = jobBody({ ...base, analysis: { ...base.analysis, listen: false, context: '' }, style: { name: 'dynamic', custom_id: 7 } });
    expect(b).toMatchObject({ has_audio: false, audio_format: 'webm', context: 'gameplay recording', custom_style_id: 7 });
    expect('style' in b).toBe(false);
  });
});

describe('the drop page QR code', () => {
  it('is the same matrix v1 drew, sized by version', async () => {
    const v1 = await import(`${V1}start/qr.js`);
    for (const text of ['https://aisloplivechat.com/c/demo-creator', 'x', 'a'.repeat(150)]) expect(qrMatrix(text)).toEqual(v1.qrMatrix(text));
    expect(qrMatrix('x')).toHaveLength(21);
    expect(() => qrMatrix('a'.repeat(400))).toThrow();
  });
});
