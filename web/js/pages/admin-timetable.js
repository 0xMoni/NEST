/* HOD timetable: one section's week, a dropdown per period. Choosing a class
   puts it in that slot; choosing "Free" clears it. Each change saves on its own.
   A lab batch or elective leaves room for another beside it in the same
   period (DS Lab A1 with AEC Lab A2); a whole-section class fills the period. */
(async function () {
  'use strict';
  var N = NEST, sb = N.sb, esc = N.esc, must = N.must;
  var me = await N.requireRole(['admin', 'hod']);
  var term = await N.currentTerm();   // pages show the current term's sections
  var edit = me.role === 'admin';      // the HOD sees each section's week; the office sets it
  var app = N.shell(me, { active: 'timetable', title: 'Timetable', sub: edit ? 'Pick a section, then a class for each period.' : 'Each section\'s week. Changes are made by the office admin.' });

  var sr = await must(N.inTerm(sb.from('sections').select('id, dept, semester, name'), 'term_id', term).order('dept').order('semester').order('name'));
  var sections = sr.data || [];
  if (!sections.length) {
    app.innerHTML = '<div class="card"><p class="empty">Create a section on the <a class="link" href="structure.html">Structure</a> page first.</p></div>';
    return;
  }
  var active = sections.filter(function (s) { return s.id === N.param('s'); })[0] || sections[0];

  var res = await Promise.all([
    must(sb.from('faculty_assignments').select('id, faculty_id, group_name, subjects!inner(code, name), profiles!faculty_id!inner(full_name)').eq('section_id', active.id)),
    must(sb.from('timetable_slots').select('id, day_of_week, period, assignment_id, faculty_assignments!inner(section_id)').eq('faculty_assignments.section_id', active.id))
  ]);
  var classes = (res[0].data || []).sort(function (a, b) { return (a.subjects.code + (a.group_name || '')).localeCompare(b.subjects.code + (b.group_name || '')); });
  // day:period -> the slots in it (more than one only for batches or electives)
  var slots = {}; (res[1].data || []).forEach(function (s) { (slots[s.day_of_week + ':' + s.period] = slots[s.day_of_week + ':' + s.period] || []).push(s); });
  var byId = {}; classes.forEach(function (c) { byId[c.id] = c; });
  function short(c) { return c.subjects.code + (c.group_name ? ' · ' + c.group_name : ''); }
  function weekly(id) {
    return Object.keys(slots).reduce(function (n, k) { return n + slots[k].filter(function (s) { return s.assignment_id === id; }).length; }, 0);
  }

  // One dropdown per class in the period, and an empty one while there's room:
  // an empty period, or one holding only batches/electives.
  function cell(d, p) {
    var here = slots[d + ':' + p] || [], taken = {};
    here.forEach(function (s) { taken[s.assignment_id] = true; });
    var grouped = here.every(function (s) { return byId[s.assignment_id] && byId[s.assignment_id].group_name; });
    var label = N.DAYS[d] + ' period ' + p;
    function select(slot) {
      var pool = classes.filter(function (c) {
        if (slot && c.id === slot.assignment_id) return true;
        if (taken[c.id]) return false;
        return here.length - (slot ? 1 : 0) === 0 || c.group_name;   // beside batches, only batches
      });
      return '<select data-day="' + d + '" data-period="' + p + '"' + (slot ? ' data-slot="' + esc(slot.id) + '"' : '') + ' aria-label="' + label + '">' +
        '<option value="">' + (slot || !here.length ? 'Free' : '+ batch') + '</option>' + pool.map(function (c) {
          return '<option value="' + esc(c.id) + '"' + (slot && slot.assignment_id === c.id ? ' selected' : '') + '>' + esc(short(c)) + '</option>';
        }).join('') + '</select>' +
        (slot && byId[slot.assignment_id] ? '<div class="who">' + esc(byId[slot.assignment_id].profiles.full_name) + '</div>' : '');
    }
    if (!edit) {
      return here.length ? here.map(function (s) {
        var c = byId[s.assignment_id];
        return c ? '<div class="code">' + esc(short(c)) + '</div><div class="nm" style="font-size:13px">' + esc(c.subjects.name) + '</div><div class="who">' + esc(c.profiles.full_name) + '</div>' : '';
      }).join('<div style="height:8px"></div>') : '<span class="dim">Free</span>';
    }
    var more = !here.length || (grouped && classes.some(function (c) { return c.group_name && !taken[c.id]; }));
    return here.map(select).join('') + (more ? select(null) : '');
  }

  var picker = '<div class="tools"><label class="field" style="min-width:220px">Section<select id="pick">' + sections.map(function (s) {
    return '<option value="' + esc(s.id) + '"' + (s.id === active.id ? ' selected' : '') + '>' + esc(N.sectionLabel(s)) + '</option>';
  }).join('') + '</select></label></div>';

  if (!classes.length) {
    app.innerHTML = picker + '<div class="card"><p class="empty">No one teaches ' + esc(N.sectionLabel(active)) + ' yet. Assign teachers on the <a class="link" href="structure.html">Structure</a> page first.</p></div>';
    wirePicker();
    return;
  }

  var head = '<tr><th class="day"></th>' + N.PERIODS.map(function (p) { return '<th>P' + p.n + '<span class="t">' + p.from + '–' + p.to + '</span></th>'; }).join('') + '</tr>';
  var body = '';
  for (var d = 1; d <= 6; d++) {
    body += '<tr><th class="day" scope="row">' + N.DAYS_SHORT[d] + '</th>' + N.PERIODS.map(function (p) {
      return '<td data-cell="' + d + ':' + p.n + '">' + cell(d, p.n) + '</td>';
    }).join('') + '</tr>';
  }

  app.innerHTML = picker +
    '<section class="card"><div class="card-head"><h2>' + esc(N.sectionLabel(active)) + '</h2><span class="aside">' + (edit ? 'Changes save as you make them' : 'View only') + '</span></div>' +
      '<div class="table-wrap"><table class="tt"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' +
      '<p class="msg" id="msg" role="status"></p>' +
    '</section>' +
    '<section class="card"><div class="card-head"><h2>Classes in this section</h2></div><ul class="list">' + classes.map(function (c) {
      var n = weekly(c.id);
      return '<li><div class="list-row"><span><span class="code" style="font-family:var(--head);font-weight:600">' + esc(c.subjects.code) + '</span> ' + esc(c.subjects.name) +
        (c.group_name ? ' <span class="pill">' + esc(c.group_name) + '</span>' : '') + ' <span class="dim">· ' + esc(c.profiles.full_name) + '</span></span>' +
        '<span class="dim" data-count="' + esc(c.id) + '">' + n + ' period' + (n === 1 ? '' : 's') + ' a week</span></div></li>';
    }).join('') + '</ul></section>';
  wirePicker();

  function wirePicker() {
    N.$('pick').addEventListener('change', function (e) { location.search = '?s=' + encodeURIComponent(e.target.value); });
  }

  function recount() {
    classes.forEach(function (c) {
      var n = weekly(c.id);
      var el = app.querySelector('[data-count="' + c.id + '"]'); if (el) el.textContent = n + ' period' + (n === 1 ? '' : 's') + ' a week';
    });
  }

  // A teacher can't be in two rooms at once: warn if they already teach
  // another section in this slot.
  async function clash(assignmentId, day, period) {
    var c = byId[assignmentId];
    // this term's timetable only: last year's slots are no clash
    var r = await N.inTerm(sb.from('timetable_slots').select('faculty_assignments!inner(faculty_id, section_id, sections!inner(dept, semester, name))')
      .eq('day_of_week', day).eq('period', period).eq('faculty_assignments.faculty_id', c.faculty_id).neq('faculty_assignments.section_id', active.id),
      'faculty_assignments.sections.term_id', term);
    if (r.error || !r.data || !r.data.length) return null;
    return c.profiles.full_name + ' already teaches ' + N.sectionLabel(r.data[0].faculty_assignments.sections) + ' then.';
  }

  app.addEventListener('change', async function (e) {
    var sel = e.target.closest('select[data-day]'); if (!sel || !edit) return;
    var day = Number(sel.getAttribute('data-day')), period = Number(sel.getAttribute('data-period')), key = day + ':' + period;
    var slotId = sel.getAttribute('data-slot'), list = slots[key] || [];
    var had = list.filter(function (s) { return s.id === slotId; })[0], want = sel.value || null, msg = N.$('msg');
    var prev = had ? had.assignment_id : '';
    // A whole-section class replaces whatever batches were in the period.
    var others = want && !byId[want].group_name ? list.filter(function (s) { return s !== had; }) : [];
    if (others.length && !confirm(byId[want].subjects.name + ' is for the whole section, so it replaces ' +
        others.map(function (s) { return short(byId[s.assignment_id]); }).join(' and ') + ' in this period. Go ahead?')) { sel.value = prev; return; }
    // Locked from the first await: a second pick while the clash check is
    // out would run its own delete and insert over this one.
    sel.disabled = true;
    try {
      if (want) {
        var warn = await clash(want, day, period);
        if (warn && !confirm(warn + ' Put them here anyway?')) { sel.value = prev; return; }
      }
      var gone = (had ? [had] : []).concat(others);
      for (var i = 0; i < gone.length; i++) {
        var del = await sb.from('timetable_slots').delete().eq('id', gone[i].id);
        if (del.error) { redraw(key); return N.say(msg, 'err', del.error.message); }
        slots[key] = (slots[key] || []).filter(function (s) { return s.id !== gone[i].id; });
      }
      if (want) {
        var ins = await sb.from('timetable_slots').insert({ assignment_id: want, day_of_week: day, period: period }).select('id, day_of_week, period, assignment_id').single();
        if (ins.error) {
          redraw(key);
          return N.say(msg, 'err', ins.error.message + (had ? ' That class is out of the period now; pick again.' : ''));
        }
        (slots[key] = slots[key] || []).push(ins.data);
      }
      redraw(key);
      recount();
      N.say(msg, 'good', N.DAYS[day] + ' P' + period + ': ' + (want ? byId[want].subjects.name : 'free') + '. Saved.');
    } finally { sel.disabled = false; }
  });

  function redraw(key) {
    var td = app.querySelector('[data-cell="' + key + '"]'), dp = key.split(':');
    if (td) td.innerHTML = cell(Number(dp[0]), Number(dp[1]));
  }
})();
