// 2D oriented-bounding-box collision for the bike and vehicles. Objects use
// half extents (hw across X, hl along local Z) and a yaw around Y. The result
// reports the minimum translation axis pointing from B toward A, so the caller
// can push the motorcycle out of the vehicle instead of letting it clip.
export function obbOverlap(ax, az, ahw, ahl, ayaw, bx, bz, bhw, bhl, byaw, out) {
  const ac = Math.cos(ayaw);
  const as = Math.sin(ayaw);
  const bc = Math.cos(byaw);
  const bs = Math.sin(byaw);
  // Local axes in world (x, z). Rotation Y maps local +X to (cos, -sin) and
  // local +Z to (sin, cos).
  const axX = ac; const axZ = -as;
  const azX = as; const azZ = ac;
  const bxX = bc; const bxZ = -bs;
  const bzX = bs; const bzZ = bc;

  const dx = ax - bx;
  const dz = az - bz;
  let bestDepth = Infinity;
  let bestNx = 0;
  let bestNz = 0;

  for (let axis = 0; axis < 4; axis++) {
    let nx;
    let nz;
    if (axis === 0) { nx = axX; nz = axZ; }
    else if (axis === 1) { nx = azX; nz = azZ; }
    else if (axis === 2) { nx = bxX; nz = bxZ; }
    else { nx = bzX; nz = bzZ; }

    const ra = ahw * Math.abs(axX * nx + axZ * nz) + ahl * Math.abs(azX * nx + azZ * nz);
    const rb = bhw * Math.abs(bxX * nx + bxZ * nz) + bhl * Math.abs(bzX * nx + bzZ * nz);
    const distance = dx * nx + dz * nz;
    const depth = ra + rb - Math.abs(distance);
    if (depth <= 0) return false;
    if (depth < bestDepth) {
      bestDepth = depth;
      const sign = distance >= 0 ? 1 : -1;
      bestNx = nx * sign;
      bestNz = nz * sign;
    }
  }

  out.hit = true;
  out.depth = bestDepth;
  out.nx = bestNx;
  out.nz = bestNz;
  return true;
}

// Swept 2D OBB check along relative Z motion (from bzPrev to bzCurr) so
// high-speed motorcycles never tunnel through vehicles or roadside obstacles.
export function sweptObbOverlap(
  ax, az, ahw, ahl, ayaw,
  bx, bzPrev, bzCurr, bhw, bhl, byaw, out
) {
  const dz = Math.abs(bzCurr - bzPrev);
  if (dz <= 0.35) {
    return obbOverlap(ax, az, ahw, ahl, ayaw, bx, bzCurr, bhw, bhl, byaw, out);
  }
  const steps = Math.min(24, Math.ceil(dz / 0.35));
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const bz = bzPrev + (bzCurr - bzPrev) * t;
    if (obbOverlap(ax, az, ahw, ahl, ayaw, bx, bz, bhw, bhl, byaw, out)) {
      return true;
    }
  }
  return false;
}

// Swept 2D OBB for two bodies that both move in the XZ plane during one
// simulation step (used for the motorcycle versus traffic at high speed).
// Relative motion is split into sub-steps no longer than 0.35 m so a closing
// speed of 67 m/s (241 km/h) can never tunnel through a 4.5 m car in one
// frame, and lateral motion onto or off lane markings is swept as well.
export function sweptObbMotion(
  axPrev, azPrev, axCurr, azCurr, ahw, ahl, ayaw,
  bxPrev, bzPrev, bxCurr, bzCurr, bhw, bhl, byaw, out
) {
  const rdx = (axCurr - bxCurr) - (axPrev - bxPrev);
  const rdz = (azCurr - bzCurr) - (azPrev - bzPrev);
  const travel = Math.max(Math.abs(rdx), Math.abs(rdz));
  const steps = Math.min(32, Math.max(1, Math.ceil(travel / 0.35)));
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const ax = axPrev + (axCurr - axPrev) * t;
    const az = azPrev + (azCurr - azPrev) * t;
    const bx = bxPrev + (bxCurr - bxPrev) * t;
    const bz = bzPrev + (bzCurr - bzPrev) * t;
    if (obbOverlap(ax, az, ahw, ahl, ayaw, bx, bz, bhw, bhl, byaw, out)) {
      return true;
    }
  }
  return false;
}
