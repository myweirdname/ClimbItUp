// The kernel of the pose calculation: everything the page can ask it. Source of src/kernel.js (AssemblyScript); after a change: node tools/buildKernel.js
export { solve, second } from "./poseForces";
export { ON, wallsClear, wallRoom, wallAdd, wallDist, wallNormal, wallSeg, wallDepth, wallDeepest } from "./wall";
export { CB, BD, BSHAPE, BHULL, BSKIN, BLINK, BPOINT, BFRONT, PB, OB, PS } from "./data";
export { SHOULDER_FIELD } from "./shoulder";
export { limits, LIM_ID, LIM_X, BAD } from "./limits";
export { discs, DISCS, DISC_AT } from "./reach";
export { slopesA, slopesB, WANT, HOLDS, LIST, LROW, JM, UOUT, QOUT, GOUT, FLOUT } from "./slopes";
export { pose, turnLimb, torsoOnly, footSpot, fillAims, angles, forgetPose, SPOT, SOLE_ON, DIRS, MEMO } from "./pose";
export { loads, evaluate, others, relaxed, given, silder, passive, neckOnly, looser, CF, WAY, RES, RA, RB, M0, M1, TT, F0, U, PM, SHARES } from "./forces"; import { COM } from "./pose"; export { SEG_M, SEG_C } from "./pose"; export const COM_AT = changetype<usize>(COM);
// The standard functions for the rest of the code (sameMath.js)
export function mathSin(x: f64): f64 { return NativeMath.sin(x); }
export function mathCos(x: f64): f64 { return NativeMath.cos(x); }
export function mathTan(x: f64): f64 { return NativeMath.tan(x); }
export function mathAsin(x: f64): f64 { return NativeMath.asin(x); }
export function mathAcos(x: f64): f64 { return NativeMath.acos(x); }
export function mathAtan(x: f64): f64 { return NativeMath.atan(x); }
export function mathAtan2(y: f64, x: f64): f64 { return NativeMath.atan2(y, x); }
export function mathExp(x: f64): f64 { return NativeMath.exp(x); }
export function mathLog(x: f64): f64 { return NativeMath.log(x); }
export function mathPow(x: f64, y: f64): f64 { return NativeMath.pow(x, y); }
export { qpRounds, qpActive } from "./qp";
export { room as dqpRoom, solveQP as dqpSolve } from "./dqp";
export { tempoRoom, tempoImprove } from "./tempo";
export { pathRoom, pathAsk, pathCorrect, pathActive, pathRows, pathX, pathPred } from "./path";
export { stepRoom, stepBase, stepAsk, stepLeft, stepPred } from "./step";
import { releaseAll } from "./mem"; import { forget as forgetDense } from "./dqp"; import { forget as forgetSparse } from "./qp"; import { forget as forgetTempo } from "./tempo";
export function emptyWork(): void { forgetDense(); forgetSparse(); forgetTempo(); releaseAll(); } // for the next solver (src/workKernel.js): only in the instance without walls
