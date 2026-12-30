// What lies where in the memory: the constants, the body, the problem (one situation), the pose. The page fills the first three (kernelData.js, same order), every number counts 8 bytes.
import { g, v3, V3 } from "./mem";

// ---- constants (CB): ends of the ranges of the joints [norm, extreme] (anatomy.js LIM), tendons, thicknesses inside the body: one source, the JS files ----
export const CB = memory.data(8 * 288);
export const SPINE = 0, NECK = 8, SHOULDER = 16, ELBOW = 38, FOREARM = 40, WRIST = 44, HIP = 52, KNEE = 74, ANKLE = 80, TILT = 88, HOOKW = 92; // flex ext lat rot · the same · er0 er90 erUp ir0 ir90 ir150 ext0 ext90 ext150 cross crossUp · flex · pro sup · flex ext rad uln · flex ext slr abd0 abd90 add0 add90 ir0 ir90 er0 er90 · flex ir er · dorsiStraight dorsiBent plantar yawIn (yawOut: YAW_OUT) · inv ev · back palm
export const SLR = 96, ELBOW_END = 97, HOLLOW = 98, EYES = 99, NECK_SHARE = 100, HEAD_UP = 101, HEEL_MAX = 102, SKIN = 103, NEAR = 104, AT_NORM = 105, AT_RATIO = 106, HAND_AT = 107, FOOT_AT = 108, SHIFT = 109, SHIFT_UNIT = 110, NEAR_HOLD = 111, HOLD_HIT = 112, HAND_LENGTH = 113, SOLE_LOW = 114;
export const SILDER = 116, SILDER_END = 140, TRUNK = 148, TRUNK_END = 156, CUBIC = 160, ELBOW_OWN = 176, BACKS = 180; // RF HAM GAS HF HE KF KE PF [upper, lower, angle] · their ends · flex ext lat rot [a, b] · ends · elbow flex, ext: 4 numbers, range, top · AT130, own end, step · flexed, extended, range, end
export const CORE = 186, DENT = 196, DUO = 202, FIST = 214, FREE_FOOT = 250, LITHE = 252, YAW_OUT = 270, THIGH_TOP = 272, TOES_OUT = 276; // thigh shin upperArm forearm foot [2] · arm-torso thigh-torso thighs arm-leg rest · hand [2], shoe 3 × [3] · 9 × [up, out, side, thumb] · LITHE: 6 × [mean, mean + 2 SD] (hip flexion, extension, knee, plantar flexion, elbow, pronation), left with right, most, one SD in degrees, ends of the hip [back, forward] · THIGH_TOP: from, to, thinner by · TOES_OUT: [norm, end]
@inline export function cb(i: i32): f64 { return g(CB, i); }

// ---- the body (BD) and its lists ----
export const BD = memory.data(8 * 176);
export const LEN = 0, FOOTLEN = 8, MALE = 9, MASS = 10, REST = 11, ZERO = 17, SEG = 33, TSH = 42, THIP = 48, THEAD = 54, TNECK = 57, TCHEST = 60, TL0 = 63, THICK = 66, STRONG = 78, NECKMAX = 100, CURVE = 104, LEVA = 128, HEADPART = 147, NSHAPE = 148, NHULL = 149, NSKIN = 150, NLINK = 151, KNEES = 152, NPOINT = 154, NFRONT = 155, HASNECK = 156, PITCH = 157, NSEG = 159, TURN_STRONG = 160;
export const BSHAPE = memory.data(8 * 6 * 16), BHULL = memory.data(8 * 18 * 48), BSKIN = memory.data(8 * 2 * 64), BLINK = memory.data(8 * 2 * 96), BPOINT = memory.data(8 * 3 * 256), BFRONT = memory.data(8 * 2 * 32);
@inline export function bd(i: i32): f64 { return g(BD, i); }
@inline export function bdv(i: i32): V3 { return v3(BD + (<usize>i << 3)); }

// ---- the problem (PB): one situation with its frame, holds, typical steps ----
export const PB = memory.data(8 * 224);
export const N_ = 0, LEANAT = 1, HASNECKCOST = 2, FLOOR = 3, WALL = 4, LOOK = 6, LOOKTO = 10, MIX = 14, HOOKED = 15, DUOS = 17, FO = 20, FU = 23, FV = 26, FN = 29, SCALE = 32, LIMB = 56, SLOTS = 184, WEIGHT = 190, NOB = 191, STAND = 192, CARRY = 198, NEXT = 199, HASDEPTH = 203, BARE = 204, LEANV = 205, CARRIES = 206; // STAND: per foot [stands, turn, play] · NEXT: limb, place · BARE: the feet look for room at the wall itself · LEANV: place of the turn of the hands in the numbers · CARRIES: the one or two limbs that carry (CARRY = 1)
export const L_ON = 0, L_LOOSE = 1, L_FREE = 2, L_ROOM = 3, L_LEAN = 4, L_NK = 5, L_NI = 6, L_SPARE = 7, L_P = 8, L_SIDE = 11, L_UP = 14, L_OUT = 17, L_WRIST = 20, L_SOLE = 23; // per limb (32 numbers); NaN = not there · SOLE: a foot in the air, how far it is from the first hold in SOLE_ON to the second (0..1)
export const OB = memory.data(8 * 6 * 4096); // holds against which the body is checked: place, radius, whose (bits)
@inline export function pb(i: i32): f64 { return g(PB, i); }
@inline export function pbv(i: i32): V3 { return v3(PB + (<usize>i << 3)); }
@inline export function lm(n: i32, i: i32): f64 { return g(PB, LIMB + 32 * n + i); }
@inline export function lmv(n: i32, i: i32): V3 { return v3(PB + (<usize>(LIMB + 32 * n + i) << 3)); }

// ---- the pose (PS) ---- limbs in the order lh rh lf rf
export const PS = memory.data(8 * 456), PS_SIZE = 456;
export const O_V = 0, O_PELVIS = 24, O_CHEST = 33, O_SKULL = 42, O_X = 51, O_LUMBAR = 54, O_CHESTPT = 57, O_HEAD = 60, O_NECK = 63, O_SUPR = 66, O_MISS = 69, O_SHIFT = 70, O_OFF = 71, O_LAG = 72, O_XY = 73, O_TURN = 75, O_LOOKED = 77, O_ROOT = 78, O_MID = 90, O_END = 102, O_TIP = 114, O_AXIS = 126, O_ANT = 138, O_ANG = 150, O_SPINE = 186, O_NECKANG = 189, O_FOOT = 192, O_ON = 216, O_HANDAX = 220, O_AIMH = 256, O_AIMHEAD = 259, O_GOT = 262, O_BEND = 271, O_SHAPE = 273, O_HULL = 321, O_HASANG = 441, O_HASBEND = 445, O_NV = 447, O_LOOKK = 448, O_LOOKA = 451, O_AIMOF = 452; // NV: how many numbers · AIMOF: neck → head for which the turn of the head was chosen (AIMH: where it is now)
@inline export function ps(i: i32): f64 { return g(PS, i); }
@inline export function psv(i: i32): V3 { return v3(PS + (<usize>i << 3)); }
@inline export function side(n: i32): f64 { return (n & 1) ? 1.0 : -1.0; }

export const D: f64 = Math.PI / 180;
