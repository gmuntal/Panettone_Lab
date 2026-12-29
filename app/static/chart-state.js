(() => {
  const usable = value => Number.isFinite(Number(value)) && value !== null && value !== '';
  function growthPoints(frames = []) {
    return frames.map(frame => {
      const manual = frame.manual_measurement;
      const automatic = frame.measurement;
      const measurement = manual?.valid && usable(manual.factor) ? manual : automatic;
      if (!frame.camera_ok || !measurement?.valid || !usable(measurement.factor)) return null;
      if (!['correct', 'manual', 'manual_reference'].includes(measurement.quality)) return null;
      return { captured_at: frame.captured_at, factor: Number(measurement.factor), photo_id: frame.id,
        source: manual?.valid && measurement === manual ? 'manual' : 'automatic' };
    }).filter(Boolean).sort((a, b) => Date.parse(a.captured_at) - Date.parse(b.captured_at));
  }
  function nearest(rows = [], time, maxDelta = Infinity) {
    const target = Date.parse(time);
    if (!Number.isFinite(target)) return null;
    let chosen = null, delta = Infinity;
    for (const row of rows) {
      const distance = Math.abs(Date.parse(row.captured_at) - target);
      if (Number.isFinite(distance) && distance < delta) { chosen = row; delta = distance; }
    }
    return delta <= maxDelta ? chosen : null;
  }
  function gapLimit(rows, fallback = 180000) {
    const gaps = rows.map((row, i) => i ? Date.parse(row.captured_at) - Date.parse(rows[i - 1].captured_at) : 0)
      .filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
    return gaps.length ? Math.max(fallback, gaps[Math.floor((gaps.length - 1) / 2)] * 2.5) : Infinity;
  }
  function domain(rows, session, now = Date.now()) {
    if (session?.started_at) return [Date.parse(session.started_at), session.ended_at ? Date.parse(session.ended_at) : now];
    const times = rows.map(row => Date.parse(row.captured_at)).filter(Number.isFinite);
    return times.length ? [Math.min(...times), Math.max(...times)] : [now - 1, now];
  }
  function rangeStart(session, range, now = Date.now()) {
    const start = Date.parse(session.started_at);
    const end = session.ended_at ? Date.parse(session.ended_at) : now;
    return ['1','3','6'].includes(range) ? Math.max(start, end - Number(range)*3600000) : start;
  }

  // Height ratios, not volume. Require consecutive observations and a stable recent trend.
  function growthSummary(points, session, now = Date.now()) {
    const minute = 60000, start = Date.parse(session.started_at);
    const end = session.ended_at ? Date.parse(session.ended_at) : now;
    const rows = [];
    for (const point of points) {
      const t = Date.parse(point.captured_at);
      if (!(t >= start && t <= end && Number.isFinite(point.factor) && point.factor > 0)) continue;
      if (rows.at(-1)?.t === t) rows.pop();
      rows.push({t, y:point.factor});
    }
    const result = {count:rows.length, hits:[], estimate:null};
    const last = rows.at(-1);
    if (!last) return result;
    for (const target of [2,3]) {
      const hit = rows.find((p,i) => p.y >= target && rows[i+1]?.y >= target &&
        rows[i+1].t - p.t <= 15*minute);
      if (hit) result.hits.push({target, time:hit.t});
    }
    const target = 2 + result.hits.length;
    if (session.ended_at || target > 3 || last.y >= target || now-last.t > 15*minute) return result;
    const recent = rows.filter(p => last.t-p.t <= 45*minute);
    const first = recent[0], span = (last.t-first.t)/minute;
    if (recent.length < 5 || span < 20 || last.y-first.y < .08 ||
        recent.some((p,i) => i && (p.t-recent[i-1].t > 15*minute || p.y < recent[i-1].y-.02))) return result;

    // Linear least squares on elapsed minutes. Suppress flat, erratic or slowing signals.
    const mean = f => recent.reduce((sum,p) => sum+f(p),0)/recent.length;
    const x = p => (p.t-first.t)/minute;
    const mx = mean(x), my = mean(p => p.y);
    const slope = mean(p => (x(p)-mx)*(p.y-my))/mean(p => (x(p)-mx)**2);
    const noise = mean(p => (p.y-my-slope*(x(p)-mx))**2);
    const tail = recent.find(p => last.t-p.t <= 15*minute);
    if (!(slope > 0) || noise > .1*mean(p => (p.y-my)**2) ||
        last.y-tail.y < .01 || last.y <= recent.at(-2).y) return result;
    const time = last.t + minute*(target-last.y)/slope;
    if (time > now && time-last.t <= 60*minute) result.estimate = {target,time};
    return result;
  }

  window.PanettoneChartState = { rangeStart, growthSummary,  growthPoints, nearest, gapLimit, domain };
})();
