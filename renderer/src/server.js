import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import {bundle} from '@remotion/bundler';
import {getCompositions, renderMedia} from '@remotion/renderer';

const app = express();
app.use(express.json({limit: '10mb'}));

const port = Number(process.env.PORT || 3000);
const dataDir = process.env.REMOTION_DATA_DIR || '/data';
const publicDir = path.join(dataDir, 'public');
const jobsDir = path.join(publicDir, 'jobs');
const openAiKey = process.env.OPENAI_API_KEY;
const elevenKey = process.env.ELEVENLABS_API_KEY;
const elevenVoiceId = process.env.ELEVENLABS_VOICE_ID;
const pexelsKey = process.env.PEXELS_API_KEY;
const soraModel = process.env.SORA_MODEL || 'sora-2';
const soraClipSeconds = String(process.env.SORA_CLIP_SECONDS || '8');
const channelName = process.env.CHANNEL_NAME || 'Pranni Tech Edu';
const jobs = new Map();
let serveUrlPromise;

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const assertConfig = (mode) => {
  const missing = [];
  if (!openAiKey) missing.push('OPENAI_API_KEY');
  if (!elevenKey) missing.push('ELEVENLABS_API_KEY');
  if (!elevenVoiceId) missing.push('ELEVENLABS_VOICE_ID');
  if (mode === 'hybrid' && !pexelsKey) missing.push('PEXELS_API_KEY');
  if (missing.length) throw new Error(`Missing configuration: ${missing.join(', ')}`);
};

const apiJson = async (url, options = {}) => {
  const response = await fetch(url, options);
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = {message: text}; }
  if (!response.ok) {
    const rawMessage = body?.error?.message || body?.detail?.message || body?.message;
    const message = !rawMessage || /<!doctype|<html/i.test(rawMessage)
      ? `HTTP ${response.status} ${response.statusText || 'request failed'}`
      : String(rawMessage).slice(0, 600);
    const error = new Error(message);
    error.status = response.status;
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter && /^\d+(?:\.\d+)?$/.test(retryAfter)) error.retryAfterMs = Number(retryAfter) * 1000;
    throw error;
  }
  return body;
};

const isTransientError = (error) => {
  const status = Number(error?.status || 0);
  return status === 408 || status === 409 || status === 429 || status >= 500
    || /fetch failed|network|socket|ECONN|ETIMEDOUT|gateway time-out/i.test(error instanceof Error ? error.message : String(error));
};

const retryTransient = async (operation, {attempts = 4, onRetry} = {}) => {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (!isTransientError(error) || attempt === attempts) throw error;
      const delayMs = Math.min(40000, Number(error?.retryAfterMs) || 5000 * (2 ** (attempt - 1)));
      onRetry?.(error, attempt + 1, delayMs);
      await sleep(delayMs);
    }
  }
  throw new Error('Transient retry loop ended unexpectedly');
};

const createSpeech = async (text) => apiJson(
  `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(elevenVoiceId)}/with-timestamps?output_format=mp3_44100_128`,
  {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'xi-api-key': elevenKey},
    body: JSON.stringify({
      text,
      model_id: 'eleven_multilingual_v2',
      voice_settings: {stability: 0.48, similarity_boost: 0.78, style: 0.18, use_speaker_boost: true},
    }),
  },
);

const captionsFromAlignment = (alignment) => {
  const chars = alignment?.characters || [];
  const starts = alignment?.character_start_times_seconds || [];
  const ends = alignment?.character_end_times_seconds || [];
  const words = [];
  let text = '';
  let start = 0;
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index];
    if (!text && char.trim()) start = starts[index] || 0;
    text += char;
    if (/\s/.test(char) || index === chars.length - 1) {
      if (text.trim()) words.push({text: text.trim(), start, end: ends[index] || start + 0.2});
      text = '';
    }
  }
  const captions = [];
  for (let index = 0; index < words.length; index += 4) {
    const chunk = words.slice(index, index + 4);
    captions.push({text: chunk.map((word) => word.text).join(' '), start: chunk[0].start, end: chunk.at(-1).end + 0.08});
  }
  return {captions, durationSeconds: Math.max(1, words.at(-1)?.end || 1)};
};

const createSoraVideo = async (prompt, onRetry) => retryTransient(async () => {
  const form = new FormData();
  form.set('model', soraModel);
  form.set('prompt', prompt);
  form.set('seconds', soraClipSeconds);
  form.set('size', '720x1280');
  return apiJson('https://api.openai.com/v1/videos', {
    method: 'POST', headers: {Authorization: `Bearer ${openAiKey}`}, body: form,
  });
}, {onRetry});

const waitForSora = async (videoId, onRetry) => {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const video = await retryTransient(() => apiJson(`https://api.openai.com/v1/videos/${videoId}`, {
      headers: {Authorization: `Bearer ${openAiKey}`},
    }), {onRetry});
    if (video.status === 'completed') return video;
    if (video.status === 'failed') throw new Error(video.error?.message || `Sora video ${videoId} failed`);
    await sleep(5000);
  }
  throw new Error(`Sora video ${videoId} timed out`);
};

const downloadSora = async (videoId, outputPath, onRetry) => {
  const contents = await retryTransient(async () => {
    const response = await fetch(`https://api.openai.com/v1/videos/${videoId}/content`, {
      headers: {Authorization: `Bearer ${openAiKey}`},
    });
    if (!response.ok) {
      const error = new Error(`Could not download Sora video ${videoId}: HTTP ${response.status} ${response.statusText}`);
      error.status = response.status;
      throw error;
    }
    return Buffer.from(await response.arrayBuffer());
  }, {onRetry});
  await fs.writeFile(outputPath, contents);
};

const downloadFile = async (url, outputPath, onRetry) => {
  const contents = await retryTransient(async () => {
    const response = await fetch(url);
    if (!response.ok) {
      const error = new Error(`Could not download stock footage: HTTP ${response.status} ${response.statusText}`);
      error.status = response.status;
      throw error;
    }
    return Buffer.from(await response.arrayBuffer());
  }, {onRetry});
  await fs.writeFile(outputPath, contents);
};

const selectPexelsFile = (video) => (video?.video_files || [])
  .filter((file) => file.file_type === 'video/mp4' && file.link && file.height && file.width && file.height >= file.width)
  .sort((left, right) => {
    const leftPortrait = left.height >= left.width ? 1 : 0;
    const rightPortrait = right.height >= right.width ? 1 : 0;
    if (leftPortrait !== rightPortrait) return rightPortrait - leftPortrait;
    const leftDistance = Math.abs(left.height - 1920) + Math.abs(left.width - 1080);
    const rightDistance = Math.abs(right.height - 1920) + Math.abs(right.width - 1080);
    return leftDistance - rightDistance;
  })[0];

const findPexelsVideo = async (query, excludedIds, onRetry) => {
  const searches = [query, 'modern technology abstract data', 'digital innovation workspace'];
  for (const search of searches) {
    const url = new URL('https://api.pexels.com/v1/videos/search');
    url.searchParams.set('query', String(search || 'technology').slice(0, 80));
    url.searchParams.set('orientation', 'portrait');
    url.searchParams.set('size', 'medium');
    url.searchParams.set('per_page', '15');
    const result = await retryTransient(() => apiJson(url, {
      headers: {Authorization: pexelsKey},
    }), {onRetry});
    const candidates = (result.videos || [])
      .filter((video) => !excludedIds.has(video.id))
      .map((video) => ({video, file: selectPexelsFile(video)}))
      .filter(({file}) => file);
    if (candidates.length) return candidates[0];
  }
  throw new Error(`Pexels returned no usable portrait video for: ${query}`);
};

const sanitizeScenePrompt = (value) => String(value || '')
  .replace(/\b(?:logo|logotype|wordmark|trademark|brand mark)\b/gi, 'abstract unbranded software symbol')
  .replace(/\bReact(?:\.js)?\b/gi, 'a modern component-based web interface')
  .replace(/\b(?:Facebook|Meta|Google|Apple|Microsoft|OpenAI|ChatGPT|YouTube|TikTok|Instagram|X|Twitter)\b/gi, 'a fictional technology platform')
  .replace(/\b(?:celebrity|famous person|public figure)\b/gi, 'anonymous fictional adult')
  .replace(/\s+/g, ' ')
  .trim();

const isModerationError = (error) => /moderation|blocked|safety|policy/i.test(
  error instanceof Error ? error.message : String(error),
);

const scenePrompt = (request, scene, index, fallback = false) => {
  const sanitized = sanitizeScenePrompt(scene.video_prompt || scene.prompt);
  return [
    'Vertical 9:16 cinematic educational B-roll for a YouTube Short.',
    'Use only fictional, unbranded environments, objects, interfaces, and anonymous adults.',
    'Do not depict identifiable real people, copyrighted characters, brand names, product logos, written text, watermarks, weapons, injury, or spoken dialogue.',
    request.visualStyle || 'Modern, realistic, high contrast, smooth camera movement.',
    fallback
      ? `Create a neutral abstract technology visualization for scene ${index + 1}: glowing geometric interface panels, flowing data particles, and smooth camera motion. ${sanitized}`
      : sanitized,
  ].filter(Boolean).join(' ');
};

const runJob = async (jobId, request) => {
  const job = jobs.get(jobId);
  const jobDir = path.join(jobsDir, jobId);
  try {
    const mode = request.mode === 'hybrid' ? 'hybrid' : 'sora';
    assertConfig(mode);
    await fs.mkdir(jobDir, {recursive: true});
    job.status = 'generating_audio';
    const speech = await createSpeech(request.voiceover);
    const audioPath = path.join(jobDir, 'voiceover.mp3');
    await fs.writeFile(audioPath, Buffer.from(speech.audio_base64, 'base64'));
    const timing = captionsFromAlignment(speech.normalized_alignment || speech.alignment);

    job.status = 'generating_scenes';
    const requestedScenes = request.scenes.slice(0, 4);
    const sceneJobs = [];
    const pexelsIds = new Set();
    const stockCredits = [];
    for (let index = 0; index < requestedScenes.length; index += 1) {
      const scene = requestedScenes[index];
      job.currentScene = index + 1;
      job.sceneProgress = `${index}/${requestedScenes.length}`;
      const onTransientRetry = (error, retryAttempt, delayMs) => {
        job.status = `retrying_scene_${index + 1}_after_temporary_error`;
        job.retry = {
          attempt: retryAttempt,
          delaySeconds: delayMs / 1000,
          httpStatus: error?.status || null,
          message: error instanceof Error ? error.message : String(error),
        };
      };
      if (mode === 'hybrid' && index > 0) {
        job.status = 'finding_stock_footage';
        const selected = await findPexelsVideo(scene.stock_query || scene.video_prompt, pexelsIds, onTransientRetry);
        pexelsIds.add(selected.video.id);
        await downloadFile(selected.file.link, path.join(jobDir, `scene-${index}.mp4`), onTransientRetry);
        stockCredits.push({
          source: 'Pexels',
          videoUrl: selected.video.url,
          creator: selected.video.user?.name || 'Pexels creator',
          creatorUrl: selected.video.user?.url,
        });
        delete job.retry;
        sceneJobs.push({
          index,
          scene,
          videoId: `pexels-${selected.video.id}`,
          durationSeconds: Math.max(1, Math.min(Number(selected.video.duration) || Number(soraClipSeconds), Number(soraClipSeconds))),
        });
        job.status = 'generating_scenes';
        job.sceneProgress = `${index + 1}/${requestedScenes.length}`;
        continue;
      }
      let lastError;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const created = await createSoraVideo(scenePrompt(request, scene, index, attempt === 1), onTransientRetry);
          await waitForSora(created.id, onTransientRetry);
          await downloadSora(created.id, path.join(jobDir, `scene-${index}.mp4`), onTransientRetry);
          delete job.retry;
          sceneJobs.push({index, scene, videoId: created.id, durationSeconds: Number(soraClipSeconds)});
          lastError = undefined;
          break;
        } catch (error) {
          lastError = error;
          if (!isModerationError(error) || attempt === 1) break;
          job.status = `retrying_scene_${index + 1}_with_safe_prompt`;
        }
      }
      if (lastError) {
        const message = lastError instanceof Error ? lastError.message : String(lastError);
        throw new Error(`Sora scene ${index + 1} failed after safe retry: ${message}`);
      }
      job.status = 'generating_scenes';
      job.sceneProgress = `${index + 1}/${requestedScenes.length}`;
    }
    delete job.currentScene;

    const clipSeconds = Number(soraClipSeconds);
    const scenes = [];
    let timelineSeconds = 0;
    let segmentIndex = 0;
    while (timelineSeconds < timing.durationSeconds) {
      const sourceScene = sceneJobs[segmentIndex % sceneJobs.length];
      const duration = Math.min(sourceScene.durationSeconds || clipSeconds, timing.durationSeconds - timelineSeconds);
      scenes.push({
        src: `jobs/${jobId}/scene-${sourceScene.index}.mp4`,
        duration,
        variant: segmentIndex,
      });
      timelineSeconds += duration;
      segmentIndex += 1;
    }

    job.status = 'rendering';
    serveUrlPromise ||= bundle({entryPoint: path.resolve('src/index.js'), publicDir});
    const serveUrl = await serveUrlPromise;
    const inputProps = {
      scenes,
      captions: timing.captions,
      audioSrc: `jobs/${jobId}/voiceover.mp3`,
      durationSeconds: timing.durationSeconds,
      channelName,
      showPexelsCredit: mode === 'hybrid',
    };
    const [composition] = await getCompositions(serveUrl, {inputProps, browserExecutable: process.env.REMOTION_BROWSER_EXECUTABLE});
    const outputPath = path.join(jobDir, 'short.mp4');
    await renderMedia({
      composition,
      serveUrl,
      codec: 'h264',
      outputLocation: outputPath,
      inputProps,
      browserExecutable: process.env.REMOTION_BROWSER_EXECUTABLE,
      chromiumOptions: {disableWebSecurity: true},
    });
    job.status = 'completed';
    job.videoUrl = `/jobs/${jobId}/video`;
    job.durationSeconds = timing.durationSeconds;
    job.mode = mode;
    job.stockCredits = stockCredits;
  } catch (error) {
    job.status = 'failed';
    job.error = error instanceof Error ? error.message : String(error);
  }
};

app.get('/health', (_request, response) => response.json({ok: true}));

app.post('/jobs', (request, response) => {
  const {voiceover, scenes} = request.body || {};
  if (typeof voiceover !== 'string' || !voiceover.trim()) return response.status(400).json({error: 'voiceover is required'});
  if (!Array.isArray(scenes) || scenes.length < 4) return response.status(400).json({error: 'at least four scenes are required'});
  const jobId = crypto.randomUUID();
  jobs.set(jobId, {id: jobId, status: 'queued', createdAt: new Date().toISOString()});
  void runJob(jobId, request.body);
  return response.status(202).json({id: jobId, status: 'queued', statusUrl: `/jobs/${jobId}`});
});

app.get('/jobs/:id', (request, response) => {
  const job = jobs.get(request.params.id);
  if (!job) return response.status(404).json({error: 'job not found'});
  return response.json(job);
});

app.get('/jobs/:id/video', async (request, response) => {
  const job = jobs.get(request.params.id);
  if (!job || job.status !== 'completed') return response.status(404).json({error: 'video not ready'});
  return response.sendFile(path.join(jobsDir, request.params.id, 'short.mp4'));
});

await fs.mkdir(jobsDir, {recursive: true});
app.listen(port, '0.0.0.0', () => console.log(`Renderer listening on ${port}`));
