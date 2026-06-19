/* ============================================================
   kmeans.js — K-Means++ Clustering Algorithm
   Pure implementation: initialization, assignment, update loop.
   ============================================================ */

'use strict';

const KMeans = (() => {

  function euclideanSq(a, b) {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
    return sum;
  }

  function nearestCentroidIdx(point, centroids) {
    let minDist = Infinity;
    let minIdx  = 0;
    for (let i = 0; i < centroids.length; i++) {
      const d = euclideanSq(point, centroids[i]);
      if (d < minDist) { minDist = d; minIdx = i; }
    }
    return minIdx;
  }

  /* K-Means++ seeding: spreads initial centroids far apart,
     dramatically reducing bad-convergence runs vs. random init. */
  function initCentroids(points, k) {
    const centroids = [points[Math.floor(Math.random() * points.length)].slice()];

    while (centroids.length < k) {
      const dists = points.map(p =>
        Math.min(...centroids.map(c => euclideanSq(p, c)))
      );
      const total = dists.reduce((a, b) => a + b, 0);
      let threshold = Math.random() * total;

      for (let i = 0; i < dists.length; i++) {
        threshold -= dists[i];
        if (threshold <= 0) {
          centroids.push(points[i].slice());
          break;
        }
      }
      /* Guard: if floating-point drift leaves threshold > 0, pick last point */
      if (centroids.length < k + 1 - (k - centroids.length)) {
        centroids.push(points[points.length - 1].slice());
      }
    }

    return centroids;
  }

  function computeMean(clusterPoints, dims) {
    if (!clusterPoints.length) return null;
    return Array.from({ length: dims }, (_, d) =>
      clusterPoints.reduce((s, p) => s + p[d], 0) / clusterPoints.length
    );
  }

  /* Run K-Means with K-Means++ initialisation.
     points   : number[][]  (normalised feature vectors)
     k        : number      (cluster count)
     maxIter  : number      (convergence cap)
     Returns  : { assignments: number[], centroids: number[][] } */
  function run(points, k, maxIter = 150) {
    const n    = points.length;
    const dims = points[0].length;
    if (n < k) k = n;

    let centroids   = initCentroids(points, k);
    let assignments = new Array(n).fill(0);

    for (let iter = 0; iter < maxIter; iter++) {
      /* Assignment step */
      const next = points.map(p => nearestCentroidIdx(p, centroids));

      /* Convergence check */
      let changed = false;
      for (let i = 0; i < n; i++) {
        if (next[i] !== assignments[i]) { changed = true; break; }
      }
      assignments = next;
      if (!changed) break;

      /* Update step */
      centroids = Array.from({ length: k }, (_, ci) => {
        const members = points.filter((_, i) => assignments[i] === ci);
        return computeMean(members, dims) || centroids[ci];
      });
    }

    return { assignments, centroids };
  }

  return { run };
})();
