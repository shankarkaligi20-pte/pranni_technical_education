import React from 'react';
import {Composition} from 'remotion';
import {ShortVideo} from './ShortVideo.js';

export const Root = () => React.createElement(Composition, {
  id: 'ShortVideo',
  component: ShortVideo,
  width: 1080,
  height: 1920,
  fps: 30,
  durationInFrames: 1800,
  defaultProps: {scenes: [], captions: [], audioSrc: '', channelName: 'Pranni Tech Edu', showPexelsCredit: false},
  calculateMetadata: ({props}) => ({
    durationInFrames: Math.max(30, Math.ceil((props.durationSeconds || 60) * 30)),
    props,
  }),
});
