'use strict';
// Size a visit before it starts (#7014). Pure: reads no file, spawns nothing, calls no network.
// A visit is one worker step's brief plus the parts sent with it; the size is in tokens, each part rounded up on its own,
// and it fits when it is no more than the share of the step's context the route's limits let a visit be sent.
// Every later sizing (plan visit, task visit, split visit, review read, the door's "too large to plan") calls this.
const { routeSteps, knownSteps, tokensFor } = require('./shapes');

function routeLimits(proc, route) {
  const block = proc && Object.prototype.hasOwnProperty.call(proc.limits || {}, route) ? proc.limits[route] : undefined;
  if (block === undefined || block === null) throw new Error(`the ${route} route has no limits block`);
  return block;
}

function sizeVisit({ proc, route, step, parts }) {
  if (!knownSteps(proc).has(step)) throw new Error(`sizeVisit: unknown step ${step}`);
  const steps = routeSteps(proc, route);
  const limits = routeLimits(proc, route);
  if (!steps.has(step)) throw new Error(`sizeVisit: ${step} is not a step of the ${route} route`);
  const { context } = steps.get(step);
  if (context === undefined) throw new Error(`sizeVisit: ${step} is a code step (no context)`);
  if (!Array.isArray(parts)) throw new Error('sizeVisit: parts must be an array');
  const byPart = parts.map((part, i) => {
    const { kind, chars } = part || {};
    if (typeof kind !== 'string' || kind === '') throw new Error(`sizeVisit: part ${i} has no kind`);
    if (!Number.isInteger(chars) || chars < 0) {
      throw new Error(`sizeVisit: part ${i} (${kind}) chars must be a non-negative integer, got ${JSON.stringify(chars)}`);
    }
    return { kind, tokens: tokensFor(chars, proc.fit.charsPerToken) };
  });
  const tokens = byPart.reduce((sum, p) => sum + p.tokens, 0);
  const may = Math.floor(context * limits.sendShare);
  return { tokens, byPart, holds: context, may, fits: tokens <= may };
}

module.exports = { routeLimits, sizeVisit };
