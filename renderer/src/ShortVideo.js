import React from 'react';
import {
  AbsoluteFill,
  Audio,
  interpolate,
  OffthreadVideo,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';

const h = React.createElement;

const Scene = ({scene, frames}) => {
  const frame = useCurrentFrame();
  const variant = Number(scene.variant || 0);
  const reverseMotion = variant % 2 === 1;
  const scale = interpolate(
    frame,
    [0, frames],
    reverseMotion ? [1.13, 1.03] : [1.02, 1.12],
    {extrapolateRight: 'clamp'},
  );
  const translateX = interpolate(
    frame,
    [0, frames],
    reverseMotion ? [2.5, -2.5] : [-2.5, 2.5],
    {extrapolateRight: 'clamp'},
  );
  const filter = variant % 3 === 1
    ? 'saturate(1.15) contrast(1.05)'
    : variant % 3 === 2
      ? 'saturate(.9) contrast(1.12) brightness(.96)'
      : 'saturate(1.02)';
  return h(AbsoluteFill, {style: {overflow: 'hidden', backgroundColor: '#07111f'}},
    h(OffthreadVideo, {
      src: staticFile(scene.src),
      muted: true,
      style: {
        width: '100%', height: '100%', objectFit: 'cover',
        objectPosition: variant % 2 === 0 ? '45% center' : '55% center',
        transform: `scale(${scale}) translateX(${translateX}%)`,
        filter,
      },
    }),
    h(AbsoluteFill, {style: {background: 'linear-gradient(180deg, rgba(1,8,20,.12) 0%, rgba(1,8,20,.05) 45%, rgba(1,8,20,.72) 100%)'}}),
  );
};

const Caption = ({captions}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const seconds = frame / fps;
  const current = captions.find((caption) => seconds >= caption.start && seconds < caption.end);
  if (!current) return null;
  return h('div', {
    style: {
      position: 'absolute', left: 70, right: 70, bottom: 260,
      display: 'flex', justifyContent: 'center', textAlign: 'center',
      fontFamily: 'Arial, sans-serif', fontSize: 68, fontWeight: 900,
      lineHeight: 1.12, color: '#fff', textTransform: 'none',
      WebkitTextStroke: '3px rgba(0,0,0,.8)',
      textShadow: '0 7px 22px rgba(0,0,0,.9)',
    },
  }, current.text);
};

export const ShortVideo = ({scenes, captions, audioSrc, channelName, showPexelsCredit}) => {
  const {fps} = useVideoConfig();
  let cursor = 0;
  const sequences = scenes.map((scene, index) => {
    const frames = Math.max(1, Math.round(scene.duration * fps));
    const from = cursor;
    cursor += frames;
    return h(Sequence, {key: `${scene.src}-${index}`, from, durationInFrames: frames},
      h(Scene, {scene, frames}),
    );
  });
  return h(AbsoluteFill, {style: {backgroundColor: '#07111f'}},
    ...sequences,
    audioSrc ? h(Audio, {src: staticFile(audioSrc)}) : null,
    h(Caption, {captions}),
    h('div', {
      style: {
        position: 'absolute', top: 70, left: 60, padding: '15px 25px',
        borderRadius: 40, background: 'rgba(3,10,25,.7)', color: '#73e6ff',
        fontFamily: 'Arial, sans-serif', fontWeight: 800, fontSize: 30,
        letterSpacing: 1,
      },
    }, channelName),
    showPexelsCredit ? h('div', {
      style: {
        position: 'absolute', top: 76, right: 55, padding: '10px 16px',
        borderRadius: 22, background: 'rgba(3,10,25,.6)', color: 'rgba(255,255,255,.82)',
        fontFamily: 'Arial, sans-serif', fontWeight: 600, fontSize: 20,
      },
    }, 'Stock footage: Pexels') : null,
  );
};
