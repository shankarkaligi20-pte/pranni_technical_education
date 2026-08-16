import {execFile} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {bundle} from '@remotion/bundler';
import {getCompositions, renderMedia} from '@remotion/renderer';

const run = promisify(execFile);
const dataDir = process.env.REMOTION_DATA_DIR || '/data';
const publicDir = path.join(dataDir, 'public');
const smokeDir = path.join(publicDir, 'smoke');
const browserExecutable = process.env.REMOTION_BROWSER_EXECUTABLE;

await fs.mkdir(smokeDir, {recursive: true});
await Promise.all([
  run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=0x123b66:s=720x1280:d=3', '-vf', 'format=yuv420p', path.join(smokeDir, 'scene-0.mp4')]),
  run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=0x6b245f:s=720x1280:d=3', '-vf', 'format=yuv420p', path.join(smokeDir, 'scene-1.mp4')]),
  run('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '6', '-q:a', '9', path.join(smokeDir, 'audio.mp3')]),
]);

const inputProps = {
  scenes: [
    {src: 'smoke/scene-0.mp4', duration: 3},
    {src: 'smoke/scene-1.mp4', duration: 3},
  ],
  captions: [
    {text: 'Remotion renderer', start: 0, end: 3},
    {text: 'Smoke test passed', start: 3, end: 6},
  ],
  audioSrc: 'smoke/audio.mp3',
  durationSeconds: 6,
  channelName: 'Pranni Tech Edu',
};

const serveUrl = await bundle({entryPoint: path.resolve('src/index.js'), publicDir});
const compositions = await getCompositions(serveUrl, {inputProps, browserExecutable});
const composition = compositions.find(({id}) => id === 'ShortVideo');
if (!composition) throw new Error('ShortVideo composition was not found');
const outputPath = path.join(dataDir, 'smoke.mp4');
await renderMedia({
  composition,
  serveUrl,
  codec: 'h264',
  outputLocation: outputPath,
  inputProps,
  browserExecutable,
  chromiumOptions: {disableWebSecurity: true},
});
console.log(`Smoke render created: ${outputPath}`);
