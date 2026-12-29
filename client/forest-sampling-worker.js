import { sampleForest } from './forest-canopy.js?v=forest-scroll-stages';

self.onmessage = async ({ data: { scenes, pointCount, guides } }) => {
  const results = await Promise.allSettled(scenes.map((index, slot) => sampleForest(index, pointCount, guides[slot])));
  const samples = results.map(result => result.status === 'fulfilled' ? result.value : null);
  self.postMessage(samples, samples.flatMap(sample => sample ? [sample.buffer] : []));
};
