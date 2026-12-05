/* Mentees: the students this teacher mentors, their edit requests, alerts,
   and the teacher's own contact card (what mentees see on their Mentor page). */
(async function () {
  'use strict';
  var N = NEST, sb = N.sb, esc = N.esc, must = N.must;
  var me = await N.requireRole('faculty');
  var term = await N.currentTerm();   // this term's figures
  var app = N.shell(me, { active: 'mentees', title: 'Mentees' });
  var SECTION_LABEL = { student: 'Student details', parent: 'Parent details', guardian: 'Guardian details', contact: 'Contact details', academic: 'Academic details', admission: 'Admission details' };

  var mentees, requests, sent, mine, summary, certs;

  async function load() {
    var res = await Promise.all([
      must(sb.from('mentorships').select('student_id, profiles!mentorships_student_id_fkey(id, full_name, usn)').eq('mentor_id', me.id)),
      must(sb.from('profile_edit_requests').select('id, student_id, section, reason, requested_at').eq('status', 'pending').order('requested_at')),
      must(sb.from('mentor_alerts').select('id, student_id, kind, urgent, title, due_text, created_at, acknowledged_at').eq('mentor_id', me.id).order('created_at', { ascending: false }).limit(30)),
      must(sb.from('profiles').select('cabin, office_hours, phone').eq('id', me.id).single()),
      // not must(): a database from before certificates has no such table
      sb.from('certificates').select('id, student_id, title, provider, issued_on, file_path, created_at, auto_check').eq('status', 'pending').order('created_at')
    ]);
    mentees = (res[0].data || []).map(function (m) { return m.profiles; }).filter(Boolean)
      .sort(function (a, b) { return (a.usn || '').localeCompare(b.usn || ''); });
    var mine_ids = {}; mentees.forEach(function (m) { mine_ids[m.id] = m; });
    requests = (res[1].data || []).filter(function (r) { return mine_ids[r.student_id]; });
    sent = res[2].data || [];
    mine = res[3].data || {};
    certs = res[4].error ? null : (res[4].data || []).filter(function (c) { return mine_ids[c.student_id]; });

    // One query for everyone's attendance, grouped here.
    summary = {};
    if (mentees.length) {
      var att = await must(N.inTerm(sb.from('v_student_attendance').select('student_id, subject_code, subject_name, held, attended, percentage, short').in('student_id', mentees.map(function (m) { return m.id; })), 'term_id', term));
      (att.data || []).forEach(function (r) {
        var s = summary[r.student_id] || (summary[r.student_id] = { held: 0, attended: 0, short: [] });
        s.held += Number(r.held); s.attended += Number(r.attended);
        if (r.short) s.short.push({ code: r.subject_code, name: r.subject_name, pct: Number(r.percentage) });
      });
      // Published marks only: drafts are the subject teacher's business until they publish.
      var sc = await must(N.inTerm(sb.from('v_student_scorecard').select('student_id, scored, max_marks').in('student_id', mentees.map(function (m) { return m.id; })), 'term_id', term));
      (sc.data || []).forEach(function (r) {
        if (r.scored == null) return;
        var s = summary[r.student_id] || (summary[r.student_id] = { held: 0, attended: 0, short: [] });
        s.scored = (s.scored || 0) + Number(r.scored); s.out = (s.out || 0) + Number(r.max_marks);
      });
    }
    render();
  }

  // What the automatic check found: advice for the mentor, who decides.
  var AUTO = { verified: ['ok', 'Check found nothing wrong'], review: ['watch', 'Check couldn’t tell'], rejected: ['risk', 'Check found a problem'] };
  function autoHtml(c) {
    var a = c.auto_check;
    if (!a) return '<div class="meta-line" style="margin-top:6px"><span class="pill muted">Not checked automatically</span> ' +
      '<button class="btn sm" data-autocheck="' + esc(c.id) + '">Run the check</button></div>';
    var k = AUTO[a.status] || AUTO.review;
    var found = [a.provider, a.course, a.issued ? 'issued ' + N.fmtDate(a.issued) : null, a.credential_id ? 'credential ' + a.credential_id : null].filter(Boolean);
    var link = a.verify_url && /^https?:\/\//i.test(a.verify_url)
      ? ' · <a href="' + esc(a.verify_url) + '" target="_blank" rel="noopener noreferrer">Open the verification link</a>' : '';
    return '<div class="meta-line" style="margin-top:6px"><span class="pill ' + k[0] + '">' + k[1] + '</span>' +
      (a.reason ? ' ' + esc(a.reason) : '') + '</div>' +
      (found.length || link ? '<div class="meta-line">' + esc(found.join(' · ')) + link + '</div>' : '') +
      '<div class="meta-line"><button class="btn sm" data-autocheck="' + esc(c.id) + '" data-force="1">Check again</button></div>';
  }

  function who(id) { var m = mentees.filter(function (x) { return x.id === id; })[0]; return m ? m.full_name + (m.usn ? ' (' + m.usn + ')' : '') : 'A student'; }

  function render() {
    N.setHead(null, mentees.length + ' student' + (mentees.length === 1 ? '' : 's') + ' assigned to you.');
    var pre = N.param('to');

    var table = !mentees.length
      ? '<p class="empty">No students have been assigned to you as mentees yet. The office sets this.</p>'
      : '<div class="table-wrap"><table class="data"><thead><tr><th>USN</th><th>Name</th><th>Attendance</th><th>Below 75% in</th><th>Marks</th><th>Open alerts</th><th></th></tr></thead><tbody>' +
        mentees.map(function (m) { return { m: m, s: summary[m.id] }; })
          .sort(function (a, b) { return ((b.s && b.s.short.length) || 0) - ((a.s && a.s.short.length) || 0); })
          .map(function (x) {
            var m = x.m, s = x.s, p = s && s.held ? N.pct(s.attended, s.held) : null, risk = s && s.short.length;
            var mk = s && s.out ? N.pct(s.scored, s.out) : null;
            var open = sent.filter(function (a) { return a.student_id === m.id && !a.acknowledged_at; }).length;
            return '<tr class="' + (risk ? 'risk' : '') + '"><td class="code">' + esc(m.usn || '') + '</td><td class="subj">' + esc(m.full_name) + '</td>' +
              '<td>' + (p == null ? '<span class="dim">No data</span>' : '<div class="pbar"><div class="track mark"><i style="width:' + Math.min(100, p) + '%"></i></div><span class="v">' + p + '%</span></div>') + '</td>' +
              '<td>' + (risk ? '<span class="pill risk">' + s.short.map(function (x) { return '<span title="' + esc(x.name || '') + '">' + esc(x.code) + ' ' + x.pct + '%</span>'; }).join(' · ') + '</span>' : p == null ? '' : '<span class="pill ok">None</span>') + '</td>' +
              '<td class="n">' + (mk == null ? '<span class="dim">—</span>' : mk + '%') + '</td>' +
              '<td class="n">' + (open || '') + '</td>' +
              '<td class="actions"><a class="btn sm" href="student.html?s=' + encodeURIComponent(m.id) + '">Report</a> <button class="btn sm" data-alert="' + esc(m.id) + '">Send alert</button></td></tr>';
          }).join('') + '</tbody></table></div>' +
        '<p class="foot-note">Attendance covers every subject your mentees study, not just yours. Marks are the average of everything published so far.</p>';

    var reqHtml = !requests.length ? '<p class="empty">No requests waiting.</p>'
      : '<ul class="list">' + requests.map(function (r) {
          return '<li><div class="list-row"><div><div class="title-line">' + esc(who(r.student_id)) + '</div>' +
            '<div class="meta-line">Wants to edit <b>' + esc(SECTION_LABEL[r.section] || r.section) + '</b> · asked ' + esc(N.fmtDateTime(r.requested_at)) + '</div>' +
            (r.reason ? '<p style="margin:6px 0 0">“' + esc(r.reason) + '”</p>' : '') + '</div>' +
            '<div class="row"><select data-hours="' + esc(r.id) + '" aria-label="How long to open it for">' +
              '<option value="24">Open for 1 day</option><option value="48" selected>Open for 2 days</option><option value="72">Open for 3 days</option><option value="168">Open for a week</option></select>' +
            '<button class="btn sm primary" data-approve="' + esc(r.id) + '">Approve</button><button class="btn sm danger" data-reject="' + esc(r.id) + '">Decline</button></div></div></li>';
        }).join('') + '</ul>';

    var certHtml = certs === null ? '' :
      '<section class="card" id="certificates"><div class="card-head"><h2>Certificates to check</h2><span class="aside">Uploaded by your mentees</span></div>' +
      (!certs.length ? '<p class="empty">Nothing waiting.</p>' : '<ul class="list">' + certs.map(function (c) {
        return '<li><div class="list-row"><div><div class="title-line">' + esc(c.title) + '</div>' +
          '<div class="meta-line">' + esc(who(c.student_id)) + (c.provider ? ' · ' + esc(c.provider) : '') + (c.issued_on ? ' · issued ' + esc(N.fmtDate(c.issued_on)) : '') +
            ' · uploaded ' + esc(N.fmtDateTime(c.created_at)) + '</div>' + autoHtml(c) +
          '<input data-note="' + esc(c.id) + '" maxlength="500" placeholder="If rejecting: what is wrong with it" aria-label="Reason, if rejecting" style="margin-top:8px;width:100%"></div>' +
          '<div class="row"><button class="btn sm" data-copen="' + esc(c.file_path) + '">Open</button>' +
          '<button class="btn sm primary" data-verify="' + esc(c.id) + '">Verify</button><button class="btn sm danger" data-creject="' + esc(c.id) + '">Reject</button></div></div></li>';
      }).join('') + '</ul>') + '<p class="msg" id="certMsg" role="status"></p></section>';

    var sentHtml = !sent.length ? '<p class="empty">You haven\'t sent any alerts yet.</p>'
      : '<div class="table-wrap"><table class="data"><thead><tr><th>To</th><th>Alert</th><th>Sent</th><th>Status</th><th></th></tr></thead><tbody>' +
        sent.map(function (a) {
          return '<tr><td>' + esc(who(a.student_id)) + '</td><td><span class="title-line">' + esc(a.title) + '</span>' + (a.urgent ? ' <span class="pill risk">Urgent</span>' : '') +
            '<div class="meta-line">' + (a.kind === 'meet' ? 'Meeting' : 'To do') + (a.due_text ? ' · due ' + esc(a.due_text) : '') + '</div></td>' +
            '<td class="dim">' + esc(N.fmtDateTime(a.created_at)) + '</td>' +
            '<td>' + (a.acknowledged_at ? '<span class="pill ok">Seen ' + esc(N.fmtDate(a.acknowledged_at, { day: 'numeric', month: 'short' })) + '</span>' : '<span class="pill watch">Not yet</span>') + '</td>' +
            '<td class="actions"><button class="btn sm" data-del="' + esc(a.id) + '">Delete</button></td></tr>';
        }).join('') + '</tbody></table></div>';

    app.innerHTML =
      '<section class="card"><div class="card-head"><h2>Your mentees</h2></div>' + table + '</section>' +
      '<section class="card" id="requests"><div class="card-head"><h2>Profile edit requests</h2><span class="aside">Approving opens the section for a while, not for good</span></div>' + reqHtml + '<p class="msg" id="reqMsg" role="status"></p></section>' +
      certHtml +
      (mentees.length ?
      '<section class="card" id="alerts"><div class="card-head"><h2>Send an alert</h2><span class="aside">Shows on their dashboard until they acknowledge it</span></div>' +
        '<form id="af" novalidate><div class="form-grid">' +
          '<label class="field">To<select name="to"><option value="all">All my mentees (' + mentees.length + ')</option>' +
            mentees.map(function (m) { return '<option value="' + esc(m.id) + '"' + (m.id === pre ? ' selected' : '') + '>' + esc(m.full_name) + (m.usn ? ' · ' + esc(m.usn) : '') + '</option>'; }).join('') + '</select></label>' +
          '<label class="field">Kind<select name="kind"><option value="task">Something to do</option><option value="meet">Come and see me</option></select></label>' +
          '<label class="field wide">Title<input name="title" maxlength="120" placeholder="Submit your lab record"></label>' +
          '<label class="field wide">Details <span class="hint">optional</span><textarea name="message" maxlength="1000"></textarea></label>' +
          '<label class="field">Due <span class="hint">optional, e.g. Friday 4pm</span><input name="due" maxlength="60"></label>' +
          '<label class="check" style="align-self:end;min-height:44px"><input type="checkbox" name="urgent"> Mark as urgent</label>' +
        '</div><button class="btn primary">Send alert</button><p class="msg" id="aMsg" role="status"></p></form></section>' : '') +
      '<section class="card"><div class="card-head"><h2>Alerts you\'ve sent</h2><span class="aside">Latest 30</span></div>' + sentHtml + '</section>' +
      '<section class="card" id="contact"><div class="card-head"><h2>Your contact card</h2><span class="aside">Mentees see this on their Mentor page</span></div>' +
        '<form id="cf" novalidate><div class="form-grid">' +
          '<label class="field">Cabin<input name="cabin" maxlength="80" placeholder="214, Block B" value="' + esc(mine.cabin || '') + '"></label>' +
          '<label class="field">Office hours<input name="hours" maxlength="120" placeholder="Mon–Wed, 2–4 pm" value="' + esc(mine.office_hours || '') + '"></label>' +
          '<label class="field">Phone<input name="phone" type="tel" maxlength="20" value="' + esc(mine.phone || '') + '"></label>' +
        '</div><button class="btn primary">Save contact card</button><p class="msg" id="cMsg" role="status"></p></form></section>';

    // Links from the home page jump to #requests or #alerts.
    var t = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (t) t.scrollIntoView();
  }

  // ---------------------------------------------------------------- actions

  app.addEventListener('click', async function (e) {
    var b;
    if ((b = e.target.closest('[data-alert]'))) {
      var f = N.$('af'); f.elements.to.value = b.getAttribute('data-alert'); N.$('alerts').scrollIntoView({ behavior: 'smooth' }); f.elements.title.focus({ preventScroll: true });
      return;
    }
    if ((b = e.target.closest('[data-approve], [data-reject]'))) {
      var approve = b.hasAttribute('data-approve'), id = b.getAttribute(approve ? 'data-approve' : 'data-reject');
      var hours = Number(app.querySelector('[data-hours="' + id + '"]').value) || 48;
      await N.busy(b, approve ? 'Approving…' : 'Declining…', async function () {
        var r = await sb.from('profile_edit_requests').update({
          status: approve ? 'approved' : 'rejected',
          decided_by: me.id,
          decided_at: new Date().toISOString(),
          // A window, not a permanent unlock.
          expires_at: approve ? new Date(Date.now() + hours * 3600 * 1000).toISOString() : null
        }).eq('id', id);
        if (r.error) return N.say(N.$('reqMsg'), 'err', r.error.message);
        N.toast(approve ? 'Approved. The section is open for ' + (hours >= 48 ? hours / 24 + ' days' : '1 day') : 'Declined');
        await load();
      });
      return;
    }
    if ((b = e.target.closest('[data-copen]'))) {
      var w = window.open('', '_blank');   // opened now, so it isn't blocked as a pop-up
      var su = await sb.storage.from('certificates').createSignedUrl(b.getAttribute('data-copen'), 300);
      if (su.error) { if (w) w.close(); return N.say(N.$('certMsg'), 'err', 'Could not open it: ' + su.error.message); }
      if (w) w.location = su.data.signedUrl; else location.href = su.data.signedUrl;
      return;
    }
    if ((b = e.target.closest('[data-autocheck]'))) {
      await N.busy(b, 'Checking…', async function () {
        var r = await sb.functions.invoke('check-certificate', { body: { id: b.getAttribute('data-autocheck'), force: b.hasAttribute('data-force') } });
        if (r.error) return N.say(N.$('certMsg'), 'err', 'The automatic check isn’t available: ' + r.error.message);
        await load();
      });
      return;
    }
    if ((b = e.target.closest('[data-verify], [data-creject]'))) {
      var ok = b.hasAttribute('data-verify'), cid = b.getAttribute(ok ? 'data-verify' : 'data-creject');
      var note = app.querySelector('[data-note="' + cid + '"]').value.trim();
      if (!ok && !note) return N.say(N.$('certMsg'), 'err', 'Say what is wrong with it, so the student can fix it.');
      await N.busy(b, ok ? 'Verifying…' : 'Rejecting…', async function () {
        var r = await sb.from('certificates').update({ status: ok ? 'verified' : 'rejected', note: ok ? null : note }).eq('id', cid);
        if (r.error) return N.say(N.$('certMsg'), 'err', r.error.message);
        N.toast(ok ? 'Verified' : 'Rejected. The student sees your reason.');
        await load();
      });
      return;
    }
    if ((b = e.target.closest('[data-del]'))) {
      if (!confirm('Delete this alert? The student will no longer see it.')) return;
      await N.busy(b, 'Deleting…', async function () {
        var r = await sb.from('mentor_alerts').delete().eq('id', b.getAttribute('data-del'));
        if (r.error) return N.toast(r.error.message);
        N.toast('Alert deleted');
        await load();
      });
    }
  });

  app.addEventListener('submit', async function (e) {
    e.preventDefault();
    var f = e.target, el = f.elements;

    if (f.id === 'af') {
      var msg = N.$('aMsg'), title = el.title.value.trim();
      if (!title) { el.title.focus(); return N.say(msg, 'err', 'Give the alert a title. It is what the student sees first.'); }
      var to = el.to.value === 'all' ? mentees.map(function (m) { return m.id; }) : [el.to.value];
      var rows = to.map(function (sid) {
        return { mentor_id: me.id, student_id: sid, kind: el.kind.value, urgent: el.urgent.checked, title: title,
                 message: el.message.value.trim() || null, due_text: el.due.value.trim() || null };
      });
      await N.busy(f.querySelector('.btn'), 'Sending…', async function () {
        var r = await sb.from('mentor_alerts').insert(rows);
        if (r.error) return N.say(msg, 'err', r.error.code === '42501' ? 'You can only send alerts to your own mentees.' : r.error.message);
        N.toast('Sent to ' + (to.length === 1 ? who(to[0]) : to.length + ' mentees'));
        await load();
      });
      return;
    }

    if (f.id === 'cf') {
      var cm = N.$('cMsg');
      var text = function (k) { return el[k].value.trim() || null; };
      await N.busy(f.querySelector('.btn'), 'Saving…', async function () {
        var r = await sb.from('profiles').update({ cabin: text('cabin'), office_hours: text('hours'), phone: text('phone') }).eq('id', me.id);
        if (r.error) return N.say(cm, 'err', r.error.message);
        mine.cabin = text('cabin'); mine.office_hours = text('hours'); mine.phone = text('phone');
        N.say(cm, 'good', 'Saved. Your mentees see this now.');
      });
    }
  });

  await load();
})();
