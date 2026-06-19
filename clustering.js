/* ============================================================
   clustering.js — RFM Clustering Orchestration
   Normalises RFM features, runs K-Means, computes per-cluster
   statistics. Designed for future extension (churn, CLV, etc.)
   ============================================================ */

'use strict';

const Clustering = (() => {

  const K = 4;

  /* Min-max normalisation → [0, 1] */
  function normalise(values) {
    const min   = Math.min(...values);
    const max   = Math.max(...values);
    const range = max - min || 1;
    return values.map(v => (v - min) / range);
  }

  /* Build feature vectors from rfmData.
     Recency is inverted so that 1.0 = purchased today, 0.0 = oldest. */
  function buildFeatureVectors(rfmData) {
    const R = normalise(rfmData.map(c => c.recency));   // lower days = better
    const F = normalise(rfmData.map(c => c.frequency));
    const M = normalise(rfmData.map(c => c.monetary));

    return rfmData.map((_, i) => [
      1 - R[i],   // inverted recency: higher = more recent
      F[i],
      M[i],
    ]);
  }

  /* Compute descriptive stats for a single cluster */
  function clusterStats(id, members) {
    const n = members.length || 1;
    return {
      id,
      size:         members.length,
      avgRecency:   members.reduce((s, c) => s + c.recency,   0) / n,
      avgFrequency: members.reduce((s, c) => s + c.frequency, 0) / n,
      avgMonetary:  members.reduce((s, c) => s + c.monetary,  0) / n,
      totalRevenue: members.reduce((s, c) => s + c.monetary,  0),
      members,
    };
  }

  /* Main entry point.
     rfmData : output of RFM.calculate()
     Returns : {
       clusters : ClusterStats[],    // one per cluster (k=4)
       customers: enriched RFM[],    // rfmData + clusterId field
       k        : number,
     }
     Returns null when fewer than k customers exist. */
  function run(rfmData) {
    if (!rfmData || rfmData.length < K) return null;

    const points              = buildFeatureVectors(rfmData);
    const { assignments }     = KMeans.run(points, K);

    /* Group members per cluster */
    const membersByCluster = Array.from({ length: K }, () => []);
    rfmData.forEach((c, i) => {
      membersByCluster[assignments[i]].push(c);
    });

    const clusters  = membersByCluster.map((members, id) => clusterStats(id, members));
    const customers = rfmData.map((c, i) => ({ ...c, clusterId: assignments[i] }));

    return { clusters, customers, k: K };
  }

  return { run, K };
})();
