# Trains the net of src/poseNet.js on the examples of tools/netExamples.js, from nothing, and writes <folder>/<tag>.js: the file that can take the place of src/poseNetWeights.js. Needs numpy only.
#   python tools/netTrain.py <folder> <tag> [--minutes 20] [--hidden 384,384] [--heads 8] [--parts "up,height,…"] [--most n] [--seed 1]
# Several guesses (heads), never the mean of two stances: only the head nearest to an answer learns from it (multiple choice learning, Guzman-Rivera 2012; Rupprecht 2017), and a score says which head is likely right.
# The size (layers, knots, heads) and the parts of the input are arguments: which are best still has to be found out [assumption]. poseNet.js reads them from the file.
import argparse, base64, glob, json, math, os, time
os.environ.setdefault('OPENBLAS_NUM_THREADS', '1'); os.environ.setdefault('OMP_NUM_THREADS', '1')
import numpy as np
a = argparse.ArgumentParser(); a.add_argument('folder'); a.add_argument('tag'); a.add_argument('--minutes', type=float, default=20); a.add_argument('--hidden', default='384,384'); a.add_argument('--heads', type=int, default=8); a.add_argument('--parts'); a.add_argument('--most', type=int); a.add_argument('--seed', type=int, default=1); a = a.parse_args()
M = json.load(open(os.path.join(a.folder, 'meta.json'))); ver, P, K, F32, MOST, FAR = M['ver'], M['pose']['size'], a.heads, np.float32, 6, 8; rng = np.random.default_rng(a.seed)

# ---- the examples ----
parts = a.parts.split(',') if a.parts else list(M['parts']); cols = np.concatenate([np.arange(M['mirror']['at'][n], M['mirror']['at'][n] + M['parts'][n]) for n in parts]); place = {c: i for i, c in enumerate(cols)}
mx = np.array([place[M['mirror']['from'][c]] for c in cols]); sx = np.array(M['mirror']['sign'], F32)[cols]; my = np.array(M['pose']['mirror']['from']); sy = np.array(M['pose']['mirror']['sign'], F32); turn = np.zeros(P, F32)  # (a part of one side only cannot be mirrored: KeyError)
for i in M['pose']['turns']: turn[i] = 2 * math.pi / M['pose']['unit'][i]
rows = [json.loads(l) for f in sorted(glob.glob(os.path.join(a.folder, 'w*.jsonl'))) for l in open(f, encoding='utf8') if l.endswith('\n')]
if any(r['ver'] != ver for r in rows): raise SystemExit('examples of other code: run "node tools/netExamples.js again" first')
rows = [r for r in rows if r['ok'] and r['ans']]; X = np.array([np.frombuffer(base64.b64decode(r['x']), F32) for r in rows])[:, cols]; Y = np.zeros((len(rows), MOST, P), F32); W = np.zeros((len(rows), MOST), F32); wall = np.array([r['seed'] for r in rows])
for i, r in enumerate(rows):
    ans = sorted(r['ans'], key=lambda q: (not q.get('used'), q['c']))[:MOST]; least = max(.05, min(q['c'] for q in ans))
    for j, q in enumerate(ans): Y[i, j] = q['y']; w = math.exp(-6 * (q['c'] / least - 1)); W[i, j] = 1 if q.get('used') else w if w > .05 else 0  # a dearer answer counts less, more than 1.5 times the cheapest not at all; the one a path really ends in always counts fully [assumption]
W /= W.sum(1, keepdims=True); names = np.unique(wall); held = np.isin(wall, rng.permutation(names)[:max(1, len(names) // 20)]); tr, va = np.where(~held)[0], np.where(held)[0]  # whole walls, never single moves, only say when to stop
if a.most: tr = rng.permutation(tr)[:a.most]
Xa = np.concatenate([X[tr], X[tr][:, mx] * sx]); Ya = np.concatenate([Y[tr], Y[tr][:, :, my] * sy]); Wa = np.concatenate([W[tr], W[tr]]); mean = Xa.mean(0); std = np.maximum(Xa.std(0), .02); norm = lambda x: np.clip((x - mean) / std, -FAR, FAR); Xa, Xv, Yv, Wv = norm(Xa), norm(X[va]), Y[va], W[va]
print(time.strftime('%H:%M'), a.tag, 'examples', len(tr), '(x2 mirrored), stop-check', len(va), 'input', X.shape[1], flush=True)

# ---- the net ----  p = [weights …, thresholds …, skip]
size = [X.shape[1], *[int(q) for q in a.hidden.split(',') if q], K * (P + 1)]; L = len(size) - 1
p = [rng.normal(0, math.sqrt(2 / m), (m, n)).astype(F32) * (.1 if i == L - 1 else 1) for i, (m, n) in enumerate(zip(size, size[1:]))] + [np.zeros(n, F32) for n in size[1:]] + [np.zeros((size[0], size[-1]), F32)]; p[2 * L - 1][:K * P] = Ya[rng.integers(len(Ya), size=K), 0].reshape(-1)  # the heads begin at real stances
def forward(x, drop=None):  # → what goes into every layer, the output
    h = [x]
    for i in range(L):
        z = h[-1] @ p[i] + p[L + i]
        if i == L - 1: return h, z + x @ p[-1]
        z = np.maximum(z, 0); h.append(z * drop[i] if drop else z)
HUB = 3.
def loss(o, y, w):  # y: batch x answers x pose → error of the pose, of the scores, slope of their sum
    B = len(o); d = o[:, :K * P].reshape(B, K, 1, P) - y[:, None]; t = turn > 0; d[..., t] -= turn[t] * np.round(d[..., t] / turn[t]); ad = np.abs(d); e = np.where(ad < HUB, .5 * d * d, HUB * (ad - .5 * HUB)).mean(-1); win = e.argmin(1); pose = (np.take_along_axis(e, win[:, None], 1)[:, 0] * w).sum(1).mean()
    q = np.zeros((B, K), F32); np.add.at(q, (np.arange(B)[:, None], win), w); s = o[:, K * P:]; pr = np.exp(s - s.max(1, keepdims=True)); pr /= pr.sum(1, keepdims=True); score = -(q * np.log(pr + 1e-9)).sum(1).mean(); eps = .03  # (the other heads learn a very little too, so that none is lost)
    r = eps / K * np.repeat(w[:, None], K, 1); np.add.at(r, (np.arange(B)[:, None], win, np.arange(y.shape[1])[None]), (1 - eps) * w); g = (np.clip(d, -HUB, HUB) * r[..., None]).sum(2) / P / B; return pose, score, np.concatenate([g.reshape(B, -1), (pr - q) / B * .3], 1).astype(F32)
m1, m2 = [np.zeros_like(q) for q in p], [np.zeros_like(q) for q in p]; best = (math.inf, None, None); t0 = time.time(); step = 0
while (f := (time.time() - t0) / (a.minutes * 60)) < 1 and not os.path.exists(os.path.join(a.folder, 'STOP')):
    i = rng.integers(len(Xa), size=256); x = (Xa[i] + rng.normal(0, .03, (256, size[0]))).astype(F32); drop = [(rng.random((256, n)) < .9).astype(F32) / .9 for n in size[1:-1]]; h, o = forward(x, drop); g = loss(o, Ya[i], Wa[i])[2]; gr = [None] * len(p); gr[-1] = x.T @ g
    for k in range(L - 1, -1, -1):
        gr[k] = h[k].T @ g; gr[L + k] = g.sum(0)
        if k: g = (g @ p[k].T) * (h[k] > 0) * drop[k - 1]
    step += 1; lr = 1.5e-3 * min(1, step / 200) * .5 * (1 + math.cos(math.pi * f))  # Adam (Kingma 2015) with weight decay (Loshchilov 2019)
    for k in range(len(p)):
        m1[k] += .1 * (gr[k] - m1[k]); m2[k] += .001 * (gr[k] ** 2 - m2[k]); p[k] -= lr * (m1[k] / (1 - .9 ** step)) / (np.sqrt(m2[k] / (1 - .999 ** step)) + 1e-8)
        if p[k].ndim == 2: p[k] *= 1 - lr * .02
    if step % 250 == 0:
        v = loss(forward(Xv)[1], Yv, Wv); s = v[0] + .3 * v[1]
        if s < best[0]: best = (s, [q.copy() for q in p], [step, round(float(v[0]), 3), round(float(v[1]), 3)])
        if step % 2500 == 0: print(step, 'check: pose', round(float(v[0]), 3), 'score', round(float(v[1]), 3), round(time.time() - t0), 's', flush=True)
p = best[1] or p; b64 = lambda q: base64.b64encode(np.ascontiguousarray(q, F32).tobytes()).decode()
out = dict(tag=a.tag, body=ver['body'], cost=ver['cost'], input=ver['input'], parts=parts, shape='layers', examples=len(tr), check=best[2], code=ver['code'], weights=dict(heads=K, mean=b64(mean), std=b64(std), skip=b64(p[-1]), layers=[dict(m=size[i + 1], W=b64(p[i]), b=b64(p[L + i])) for i in range(L)]))
open(os.path.join(a.folder, a.tag + '.js'), 'w', newline='\n').write('// The weights of the net in poseNet.js. Written by tools/netTrain.py, do not edit.\nexport default ' + json.dumps(out) + ';\n'); print(time.strftime('%H:%M'), 'ready', a.tag, 'steps', step, 'best', best[2], flush=True)
