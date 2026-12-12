// Reconstructed dry paths and authored checkpoint chains are separate observations.
// Bands are marginal quartiles of the longitudinal position and unsigned lateral
// distance at peak deflection, divided by chord length. No source positions.
export const approachStudies = [
  {
    id: "thorner02",
    revision: "359ffe7159a04cdb3dc1ad6c1ebe9120a01ad27b8494a225ec7c52f425b214ee",
    document: "388c97675de87681eade82f89dab585091e1b5596af139c3853d22c0437c8504",
    kind: "traced dry paths",
    available: 5,
    samples: 3,
    bands: [
      {
        progress: 0.3875,
        offset: 0.1419,
      },
      {
        progress: 0.5584,
        offset: 0.148,
      },
      {
        progress: 0.6101,
        offset: 0.1843,
      },
    ],
  },
  {
    id: "thorner03",
    revision: "b47a19a9f34eb510eb4d1ea4205461b212da2358d30befdc5d69c39b12d83a43",
    document: "a233311630ae9c30c5b56d9092315f498b4f2391de8c138a9482184b1a8b1c41",
    kind: "checkpoint chains",
    available: 2,
    samples: 2,
    bands: [
      {
        progress: 0.4982,
        offset: 0.145,
      },
      {
        progress: 0.5071,
        offset: 0.1661,
      },
      {
        progress: 0.516,
        offset: 0.1873,
      },
    ],
  },
] as const;

export function approachProposal(
  source: string,
  revision: string | undefined,
  seed: number,
  index: number,
  length: number,
) {
  const study = approachStudies.find((m) => m.id === source && m.revision === revision);
  if (!study || index < 1 || length < 20) return undefined;
  const pair = Math.floor((index - 1) / 2);
  const band = (((seed >>> 0) % 3) + pair) % 3;
  const sign = (index % 2 ? 1 : -1) * ((seed >>> (3 + pair)) & 1 ? -1 : 1);
  return {
    source,
    revision: study.revision,
    document: study.document,
    kind: study.kind,
    samples: study.samples,
    quartile: band + 1,
    ...study.bands[band],
    sign,
  };
}
