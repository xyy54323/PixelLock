importScripts('alignment.js');

self.onmessage = ({ data: { base, candidate, edit } }) => {
  self.postMessage(ImageAlign.estimate(base, candidate, edit));
};
