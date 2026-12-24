(() => {
  'use strict';

  const storageKey = 'random-rockers-local-preview-v1';
  const user = 'preview-user';
  const roles = ['Vocal', 'Rhythm Guitar', 'Lead Guitar', 'Bass', 'Keys', 'Drums'];
  let sequence = 0;
  const id = () => 'preview-' + Date.now() + '-' + (++sequence);

  function initialData() {
    const jam = 'preview-jam';
    const songs = [
      { rr_jamsongid: 'preview-song-1', rr_name: 'Open Road', rr_artist: 'Sample Band', rr_durmins: 4.25 },
      { rr_jamsongid: 'preview-song-2', rr_name: 'Midnight Train', rr_artist: 'The Examples', rr_durmins: 3.5 },
      { rr_jamsongid: 'preview-song-3', rr_name: 'Summer Skies', rr_artist: 'Sample Band', rr_durmins: 5 }
    ];
    const data = {
      rr_jams: [{ rr_jamid: jam, rr_name: 'Friday Night Jam', rr_plannedstart: '2027-01-09T03:00:00Z' }],
      rr_jamparticipants: [
        { rr_jamparticipantid: 'preview-p1', rr_playername: 'You', rr_isjamadmin: true, rr_participationstatus: 'Going', _rr_jamid_value: jam, _rr_contactid_value: user },
        { rr_jamparticipantid: 'preview-p2', rr_playername: 'Alex', rr_participationstatus: 'Going', _rr_jamid_value: jam, _rr_contactid_value: 'preview-alex' },
        { rr_jamparticipantid: 'preview-p3', rr_playername: 'Sam', rr_participationstatus: 'Tentative', _rr_jamid_value: jam, _rr_contactid_value: 'preview-sam' }
      ],
      rr_jamsongs: songs,
      rr_jamsonglinks: [], rr_jamlinks: [],
      rr_jamsongroles: [],
      rr_jamknowledges: [],
      rr_jamsuggestions: [],
      rr_jamslots: [],
      rr_jamvolunteers: [],
      rr_jamplaies: [],
      rr_jamplayplayers: [],
      previewNotes: {},
      previewMessages: []
    };
    songs.forEach((song, index) => {
      const suggestion = 'preview-suggestion-' + (index + 1);
      data.rr_jamsuggestions.push({ rr_jamsuggestionid: suggestion, rr_playorder: index + 1, _rr_jamid_value: jam, _rr_songid_value: song.rr_jamsongid });
      roles.forEach((role, roleIndex) => {
        const roleId = 'preview-role-' + index + '-' + roleIndex;
        const slotId = 'preview-slot-' + index + '-' + roleIndex;
        data.rr_jamsongroles.push({ rr_jamsongroleid: roleId, rr_role: role, _rr_songid_value: song.rr_jamsongid });
        data.rr_jamslots.push({ rr_jamslotid: slotId, rr_role: role, _rr_suggestionid_value: suggestion });
        if (index === 0 && roleIndex === 0) {
          data.rr_jamknowledges.push({ rr_name: 'You', _rr_contactid_value: user, _rr_songroleid_value: roleId });
          data.rr_jamvolunteers.push({ rr_jamvolunteerid: 'preview-volunteer', rr_playername: 'You', _rr_contactid_value: user, _rr_slotid_value: slotId });
        }
        if (index === 0 && roleIndex === 3) {
          data.rr_jamknowledges.push({ rr_name: 'Alex', _rr_contactid_value: 'preview-alex', _rr_songroleid_value: roleId });
          data.rr_jamvolunteers.push({ rr_jamvolunteerid: 'preview-volunteer-alex', rr_playername: 'Alex', _rr_contactid_value: 'preview-alex', _rr_slotid_value: slotId });
        }
      });
    });
    ['Saxophone', 'Percussion'].forEach((role, index) => {
      data.rr_jamsongroles.push({ rr_jamsongroleid: 'preview-extra-role-' + index, rr_role: role, _rr_songid_value: 'preview-song-1' });
      data.rr_jamslots.push({ rr_jamslotid: 'preview-extra-slot-' + index, rr_role: role, _rr_suggestionid_value: 'preview-suggestion-1' });
    });
    data.previewNotes['preview-suggestion-1'] = 'Try a quieter intro.';
    data.previewMessages.push(
      { jamId: jam, suggestionId: null, author: 'Alex', text: 'Looking forward to the jam!', createdAt: '2027-01-08T19:00:00Z' },
      { jamId: jam, suggestionId: 'preview-suggestion-1', author: 'Sam', text: 'Should we slow down the intro?', createdAt: '2027-01-08T20:00:00Z' }
    );
    return data;
  }

  let data;
  try { data = JSON.parse(localStorage.getItem(storageKey)); } catch (_) {}
  if (!data || !Array.isArray(data.rr_jams)) data = initialData();
  if (!data.previewNotes || typeof data.previewNotes !== 'object') data.previewNotes = {};
  if (!Array.isArray(data.previewMessages)) data.previewMessages = [];
  if (!Array.isArray(data.rr_jamsonglinks)) data.rr_jamsonglinks = [];
  if (!Array.isArray(data.rr_jamlinks)) data.rr_jamlinks = [];
  function addSampleSongLinks() {
    if (data.previewSongLinksV1) return;
    for (const song of data.rr_jamsongs) {
      if (song.rr_link && !data.rr_jamsonglinks.some(link => link._rr_songid_value === song.rr_jamsongid && link.rr_url === song.rr_link))
        data.rr_jamsonglinks.push({ rr_jamsonglinkid: id(), rr_name: 'Video', rr_url: song.rr_link, _rr_songid_value: song.rr_jamsongid });
    }
    for (const [songId, name, url] of [
      ['preview-song-1', 'Video', 'https://example.test/open-road'],
      ['preview-song-1', 'Lyrics', 'https://example.test/open-road-lyrics'],
      ['preview-song-2', 'Chords', 'https://example.test/midnight-train']
    ]) {
      if (data.rr_jamsongs.some(song => song.rr_jamsongid === songId) &&
          !data.rr_jamsonglinks.some(link => link._rr_songid_value === songId && link.rr_url === url))
        data.rr_jamsonglinks.push({ rr_jamsonglinkid: id(), rr_name: name, rr_url: url, _rr_songid_value: songId });
    }
    data.previewSongLinksV1 = true; save();
  }
  addSampleSongLinks();
  function addSampleJams() {
    if (data.previewSampleJamsV1) return;
    const now = Date.now(), day = 24 * 60 * 60 * 1000;
    const samples = [
      ['upcoming-1', 'Saturday Rock Jam', 7, false],
      ['upcoming-2', 'Blues and Rock Night', 21, false],
      ['upcoming-3', 'Weekend Jam Session', 35, false],
      ['past-1', 'Classic Rock Jam', -7, true],
      ['past-2', 'Neighborhood Jam', -21, true],
      ['past-3', 'Sunday Rock Session', -42, true]
    ];
    samples.forEach(([suffix, name, offset, ended], index) => {
      const jamId = 'preview-sample-' + suffix;
      if (data.rr_jams.some(jam => jam.rr_jamid === jamId)) return;
      const start = new Date(now + offset * day).toISOString();
      data.rr_jams.push({
        rr_jamid: jamId, rr_name: name, rr_plannedstart: start,
        rr_jamstatus: ended ? 'Ended' : 'Planned',
        rr_description: 'Sample jam for the local preview.',
        ...(ended ? { rr_startedat: start } : {})
      });
      data.rr_jamparticipants.push(
        { rr_jamparticipantid: jamId + '-you', rr_playername: 'You', rr_isjamadmin: true, rr_participationstatus: 'Going', _rr_jamid_value: jamId, _rr_contactid_value: user },
        { rr_jamparticipantid: jamId + '-alex', rr_playername: 'Alex', rr_participationstatus: 'Going', _rr_jamid_value: jamId, _rr_contactid_value: 'preview-alex' },
        { rr_jamparticipantid: jamId + '-sam', rr_playername: 'Sam', rr_participationstatus: index % 2 ? 'Going' : 'Tentative', _rr_jamid_value: jamId, _rr_contactid_value: 'preview-sam' }
      );
    });
    data.previewSampleJamsV1 = true;
    save();
  }
  addSampleJams();
  function addSamplePeople() {
    if (data.previewPeopleV1) return;
    if (!Array.isArray(data.previewPeople)) data.previewPeople = [];
    const names = ['Avery Stone', 'Bailey Rivers', 'Cameron Reed', 'Charlie Lane', 'Dakota Wells',
      'Drew Parker', 'Eden Brooks', 'Emerson Gray', 'Finley West', 'Harper Quinn', 'Jamie Cole',
      'Jordan Ellis', 'Kai Morgan', 'Logan Hayes', 'Micah Bell', 'Morgan Blake', 'Parker Ross',
      'Quinn Taylor', 'Riley James', 'Sage Cooper'];
    const people = [
      { id: user, name: 'You', roles: ['Administrators'] },
      { id: 'preview-alex', name: 'Alex', roles: ['Jam participants'] },
      { id: 'preview-sam', name: 'Sam', roles: ['Jam participants'] },
      ...names.map((name, index) => ({ id: 'preview-person-' + (index + 1), name, roles: ['Jam participants'] }))
    ];
    for (const person of people) if (!data.previewPeople.some(existing => existing.id === person.id)) data.previewPeople.push(person);
    data.previewPeopleV1 = true; save();
  }
  addSamplePeople();
  function addSampleKnowledge() {
    if (data.previewKnowledgeSamplesV1) return;
    const assignments = [
      ['preview-role-0-0', 'preview-sam'], ['preview-role-0-0', 'preview-alex'],
      ['preview-role-0-1', 'preview-person-1'], ['preview-role-0-1', 'preview-person-2'],
      ['preview-role-0-2', 'preview-person-3'], ['preview-role-0-3', 'preview-alex'],
      ['preview-role-0-3', 'preview-person-4'], ['preview-role-0-4', 'preview-sam'],
      ['preview-role-0-5', 'preview-person-5'], ['preview-extra-role-0', 'preview-person-6'],
      ['preview-role-1-0', 'preview-person-7'], ['preview-role-1-0', 'preview-sam'],
      ['preview-role-1-1', 'preview-alex'], ['preview-role-1-2', 'preview-person-2'],
      ['preview-role-1-3', 'preview-person-8'], ['preview-role-1-4', 'preview-person-9'],
      ['preview-role-1-5', 'preview-person-5'], ['preview-role-2-0', 'preview-person-10'],
      ['preview-role-2-1', 'preview-person-1'], ['preview-role-2-2', 'preview-alex'],
      ['preview-role-2-3', 'preview-person-4'], ['preview-role-2-4', 'preview-person-9'],
      ['preview-role-2-5', 'preview-sam'], ['preview-extra-role-1', 'preview-person-6']
    ];
    for (const [roleId, personId] of assignments) {
      const person = data.previewPeople.find(item => item.id === personId);
      if (!person || !data.rr_jamsongroles.some(role => role.rr_jamsongroleid === roleId) ||
          data.rr_jamknowledges.some(item => item._rr_songroleid_value === roleId && item._rr_contactid_value === personId)) continue;
      data.rr_jamknowledges.push({ rr_name: person.name, _rr_contactid_value: personId, _rr_songroleid_value: roleId });
    }
    data.previewKnowledgeSamplesV1 = true;
    save();
  }
  addSampleKnowledge();
  function addLargerSampleGroups() {
    if (data.previewKnowledgeSamplesV2) return;
    const groups = [
      ['preview-role-0-0', ['preview-person-1', 'preview-person-2']],
      ['preview-role-0-1', ['preview-person-3', 'preview-person-4', 'preview-person-5']],
      ['preview-role-0-2', ['preview-person-1', 'preview-person-4', 'preview-person-5', 'preview-sam']],
      ['preview-role-0-3', ['preview-person-1', 'preview-person-5', 'preview-person-6']],
      ['preview-role-0-4', ['preview-person-1', 'preview-person-3', 'preview-person-7', 'preview-person-9']],
      ['preview-role-0-5', ['preview-alex', 'preview-person-2', 'preview-person-6', 'preview-sam']],
      ['preview-extra-role-0', ['preview-person-1', 'preview-person-8', 'preview-sam', 'preview-alex']],
      ['preview-role-1-0', ['preview-alex', 'preview-person-8', 'preview-person-9']]
    ];
    for (const [roleId, people] of groups) {
      if (!data.rr_jamsongroles.some(role => role.rr_jamsongroleid === roleId)) continue;
      const known = new Set(data.rr_jamknowledges.filter(item => item._rr_songroleid_value === roleId).map(item => item._rr_contactid_value));
      for (const personId of people) {
        const person = data.previewPeople.find(item => item.id === personId);
        if (known.size >= 5) break;
        if (!person || known.has(personId)) continue;
        data.rr_jamknowledges.push({ rr_name: person.name, _rr_contactid_value: personId, _rr_songroleid_value: roleId });
        known.add(personId);
      }
    }
    data.previewKnowledgeSamplesV2 = true;
    save();
  }
  addLargerSampleGroups();
  for (const jam of data.rr_jams.filter(item => item.rr_jamstatus === 'Ended')) markParticipantsWent(jam.rr_jamid);
  save();
  const hasRole = (id, role) => Boolean(data.previewPeople?.find(person => person.id === id)?.roles?.includes(role));
  const canEdit = () => hasRole(user, 'Administrators') || hasRole(user, 'Jam participants');
  function syncConversations() {
    data.rr_jamknowledges.forEach(item => {
      if (!item.rr_name) item.rr_name = data.previewPeople?.find(person => person.id === item._rr_contactid_value)?.name || 'Player';
    });
    data.rr_jamsuggestions.forEach(item => { item.rr_notes = data.previewNotes[item.rr_jamsuggestionid] || ''; });
    data.rr_jammessages = data.previewMessages.map((message, index) => ({
      rr_jammessageid: 'preview-message-' + index, rr_message: message.text, rr_playername: message.author,
      createdon: message.createdAt, _rr_jamid_value: message.jamId, _rr_suggestionid_value: message.suggestionId,
      _rr_createdbycontact_value: message.createdBy, _rr_modifiedbycontact_value: message.modifiedBy,
      rr_contactmodifiedon: message.modifiedAt
    }));
  }
  syncConversations();
  function save() { try { localStorage.setItem(storageKey, JSON.stringify(data)); } catch (_) {} }
  window.addEventListener?.('storage', event => {
    if (event.key !== storageKey || !event.newValue) return;
    try {
      const updated = JSON.parse(event.newValue);
      if (Array.isArray(updated?.rr_jams)) { data = updated; syncConversations(); }
    } catch (_) {}
  });
  function find(table, field, value) {
    const result = data[table].find(row => row[field] === value);
    if (!result) throw new Error('Sample record not found.');
    return result;
  }
  function participant(jamId, confirmed) {
    const member = data.rr_jamparticipants.find(row => row._rr_jamid_value === jamId && row._rr_contactid_value === user);
    const status = member?.rr_participationstatus || 'Going';
    if (!member || (!confirmedAttendance(member) && (confirmed || status !== 'Tentative')))
      throw new Error(confirmed ? 'Only Going participants can edit notes.' : 'Only jam participants can post messages.');
    return member;
  }
  function suggestionInJam(jamId, suggestionId) {
    const suggestion = find('rr_jamsuggestions', 'rr_jamsuggestionid', suggestionId);
    if (suggestion._rr_jamid_value !== jamId) throw new Error('The song is not in this jam.');
    return suggestion;
  }
  function stampPreview(row, created, timestamp = new Date().toISOString()) {
    const name = data.previewPeople.find(person => person.id === user)?.name || 'Player';
    if (created) { row.createdon = timestamp; row._rr_createdbycontact_value = user; row.rr_CreatedByContact = { fullname: name }; }
    row.rr_contactmodifiedon = timestamp; row._rr_modifiedbycontact_value = user; row.rr_ModifiedByContact = { fullname: name };
  }
  window.jamPreviewFeatures = {
    get canEdit() { return canEdit(); },
    get isAdministrator() { return hasRole(user, 'Administrators'); },
    getNote(jamId, suggestionId) {
      suggestionInJam(jamId, suggestionId);
      return data.previewNotes[suggestionId] || '';
    },
    saveNote(jamId, suggestionId, text, expected) {
      participant(jamId, true); suggestionInJam(jamId, suggestionId);
      if ((data.previewNotes[suggestionId] || '') !== expected) throw new Error('Notes changed. Close and reopen them before saving.');
      if (text.length > 4000) throw new Error('Notes must be 4000 characters or fewer.');
      data.previewNotes[suggestionId] = text; stampPreview(suggestionInJam(jamId, suggestionId), false); syncConversations(); save();
    },
    getMessages(jamId) {
      return data.previewMessages.filter(message => message.jamId === jamId);
    },
    postMessage(jamId, suggestionId, text) {
      const member = participant(jamId, false);
      if (suggestionId) suggestionInJam(jamId, suggestionId);
      text = text.trim();
      if (!text || text.length > 2000) throw new Error('Enter a message of at most 2000 characters.');
      const timestamp = new Date().toISOString();
      data.previewMessages.push({ jamId, suggestionId: suggestionId || null, author: member.rr_playername || 'Player', text,
        createdAt: timestamp, createdBy: user, modifiedBy: user, modifiedAt: timestamp });
      syncConversations();
      save();
    }
  };
  function songRole(songId, name) {
    let role = data.rr_jamsongroles.find(row => row._rr_songid_value === songId && row.rr_role.toLowerCase() === name.toLowerCase());
    if (!role) {
      role = { rr_jamsongroleid: id(), rr_role: name, _rr_songid_value: songId };
      data.rr_jamsongroles.push(role);
    }
    return role;
  }
  function addSong(payload) {
    const song = {
      rr_jamsongid: id(), rr_name: payload.title.trim(), rr_artist: payload.artist || '',
      rr_link: payload.link || '', rr_durmins: payload.durationMinutes === '' ? null : Number(payload.durationMinutes)
    };
    data.rr_jamsongs.push(song);
    (payload.roles || '').split(',').map(name => name.trim()).filter(Boolean).forEach(name => songRole(song.rr_jamsongid, name));
    return song;
  }
  function suggest(jamId, songId) {
    if (data.rr_jamsuggestions.some(row => row._rr_jamid_value === jamId && row._rr_songid_value === songId))
      throw new Error('This song is already suggested for the jam.');
    const suggestion = { rr_jamsuggestionid: id(), rr_playorder: data.rr_jamsuggestions.length + 1, _rr_jamid_value: jamId, _rr_songid_value: songId };
    data.rr_jamsuggestions.push(suggestion);
    data.rr_jamsongroles.filter(role => role._rr_songid_value === songId).forEach(role => {
      data.rr_jamslots.push({ rr_jamslotid: id(), rr_role: role.rr_role, _rr_suggestionid_value: suggestion.rr_jamsuggestionid });
    });
  }
  function activeSuggestion(id) {
    const suggestion = find('rr_jamsuggestions', 'rr_jamsuggestionid', id);
    if (suggestion.rr_isremoved) throw new Error('Restore the song before changing its sign-ups or roles.');
    const plays = data.rr_jamplaies.filter(play => play._rr_suggestionid_value === id);
    if (plays.some(play => play.rr_endedat)) throw new Error('Replay the song to change sign-ups or roles.');
    if (plays.some(play => !play.rr_endedat)) throw new Error('Roles cannot change while this song is in progress.');
    return suggestion;
  }
  function activeSlot(id) {
    const slot = find('rr_jamslots', 'rr_jamslotid', id);
    activeSuggestion(slot._rr_suggestionid_value);
    return slot;
  }
  function requireJamAdmin(jamId) {
    if (hasRole(user, 'Administrators')) return;
    if (!data.rr_jamparticipants.some(person => person._rr_jamid_value === jamId && person._rr_contactid_value === user &&
        person.rr_isjamadmin && confirmedAttendance(person)))
      throw new Error('Only jam administrators can manage participants.');
  }
  function confirmedAttendance(member) {
    const status = member.rr_participationstatus || 'Going';
    return status === 'Going' || (status === 'Went' && data.rr_jams.some(jam =>
      jam.rr_jamid === member._rr_jamid_value && jam.rr_jamstatus === 'Ended'));
  }
  function statusForJam(jamId, status) {
    if (!['Going', 'Went', 'Tentative', 'DroppedOut'].includes(status)) throw new Error('Choose a participation status.');
    const ended = find('rr_jams', 'rr_jamid', jamId).rr_jamstatus === 'Ended';
    if (status === 'Went' && !ended) throw new Error('Went is only available for ended jams.');
    return ended && status === 'Going' ? 'Went' : status;
  }
  function markParticipantsWent(jamId) {
    for (const member of data.rr_jamparticipants.filter(person => person._rr_jamid_value === jamId &&
        (person.rr_participationstatus || 'Going') === 'Going')) member.rr_participationstatus = 'Went';
  }
  function updateParticipantStatus(member, status) {
    const jamId = member._rr_jamid_value;
    status = statusForJam(jamId, status);
    const confirmed = status === 'Going' || status === 'Went';
    if (!confirmed && member.rr_isjamadmin)
      throw new Error('Jam administrators must be Going. Remove your administrator role before changing attendance.');
    if (!confirmed && data.rr_jamplaies.some(play => play._rr_jamid_value === jamId && !play.rr_endedat))
      throw new Error('Participation status cannot change while a song is in progress.');
    if (!confirmed && (member.rr_participationstatus || 'Going') !== status) {
      const suggestions = new Set(data.rr_jamsuggestions.filter(item => item._rr_jamid_value === jamId).map(item => item.rr_jamsuggestionid));
      for (const slot of data.rr_jamslots.filter(item => suggestions.has(item._rr_suggestionid_value))) {
        const selected = data.rr_jamvolunteers.find(item => item.rr_jamvolunteerid === slot._rr_selectedvolunteerid_value);
        if (selected?._rr_contactid_value === member._rr_contactid_value) slot._rr_selectedvolunteerid_value = null;
      }
    }
    member.rr_participationstatus = status;
  }
  function searchParticipants(term) {
    const search = String(term || '').trim().toLowerCase();
    if (search.length > 100) throw new Error('search is too long.');
    const people = data.previewPeople.filter(person => person.roles?.includes('Jam participants') &&
      person.active !== false && person.name?.trim() && person.name.toLowerCase().includes(search))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { people: people.slice(0, 20).map(person => ({ id: person.id, name: person.name })), more: people.length > 20 };
  }
  function act(action, payload) {
    if (!canEdit()) throw new Error('Only Jam participants or Administrators can edit or search.');
    const auditTables = ['rr_jams', 'rr_jamlinks', 'rr_jamparticipants', 'rr_jamsongs', 'rr_jamsonglinks', 'rr_jamsongroles', 'rr_jamknowledges',
      'rr_jamsuggestions', 'rr_jamslots', 'rr_jamvolunteers', 'rr_jamplaies', 'rr_jamplayplayers'];
    const before = new Map(auditTables.flatMap(table => data[table].map(row => [row, JSON.stringify(row)])));
    switch (action) {
      case 'searchParticipants': {
        find('rr_jams', 'rr_jamid', payload.jamId);
        return searchParticipants(payload.search);
      }
      case 'searchSongPlayers': {
        if (!hasRole(user, 'Administrators')) throw new Error('Only a Random Rockers administrator can manage song players.');
        return searchParticipants(payload.search);
      }
      case 'addParticipants': {
        const jam = find('rr_jams', 'rr_jamid', payload.jamId);
        requireJamAdmin(jam.rr_jamid);
        if (!Array.isArray(payload.contactIds) || !payload.contactIds.length || payload.contactIds.length > 100 ||
            new Set(payload.contactIds).size !== payload.contactIds.length) throw new Error('Select valid participants to add.');
        const people = payload.contactIds.map(id => {
          const person = data.previewPeople.find(item => item.id === id);
          if (!person || person.active === false || !person.name?.trim() || !person.roles?.includes('Jam participants'))
            throw new Error('Only active named contacts in the Jam participants role can be added.');
          if (data.rr_jamparticipants.some(item => item._rr_jamid_value === jam.rr_jamid && item._rr_contactid_value === id))
            throw new Error('A selected person is already a participant. Refresh and try again.');
          return person;
        });
        for (const person of people) data.rr_jamparticipants.push({ rr_jamparticipantid: id(), rr_playername: person.name,
          rr_isjamadmin: false, rr_participationstatus: statusForJam(jam.rr_jamid, 'Going'), _rr_jamid_value: jam.rr_jamid, _rr_contactid_value: person.id });
        break;
      }
      case 'removeParticipant': {
        const person = find('rr_jamparticipants', 'rr_jamparticipantid', payload.participantId), jamId = person._rr_jamid_value;
        requireJamAdmin(jamId);
        if (data.rr_jamplaies.some(play => play._rr_jamid_value === jamId && !play.rr_endedat))
          throw new Error('Stop the current song before removing participants.');
        if (person.rr_isjamadmin && !data.rr_jamparticipants.some(other => other !== person && other._rr_jamid_value === jamId &&
            other.rr_isjamadmin && confirmedAttendance(other)))
          throw new Error('Assign another Going jam administrator before removing this participant.');
        const suggestions = new Set(data.rr_jamsuggestions.filter(item => item._rr_jamid_value === jamId).map(item => item.rr_jamsuggestionid));
        const slots = data.rr_jamslots.filter(item => suggestions.has(item._rr_suggestionid_value));
        const slotIds = new Set(slots.map(item => item.rr_jamslotid));
        const removed = data.rr_jamvolunteers.filter(item => slotIds.has(item._rr_slotid_value) && item._rr_contactid_value === person._rr_contactid_value);
        for (const slot of slots) if (removed.some(item => item.rr_jamvolunteerid === slot._rr_selectedvolunteerid_value)) slot._rr_selectedvolunteerid_value = null;
        data.rr_jamvolunteers = data.rr_jamvolunteers.filter(item => !removed.includes(item));
        data.rr_jamparticipants = data.rr_jamparticipants.filter(item => item !== person);
        break;
      }
      case 'volunteer':
        activeSlot(payload.slotId);
        if (!data.rr_jamvolunteers.some(row => row._rr_slotid_value === payload.slotId && row._rr_contactid_value === user))
          data.rr_jamvolunteers.push({ rr_jamvolunteerid: id(), rr_playername: 'You', _rr_contactid_value: user, _rr_slotid_value: payload.slotId });
        break;
      case 'withdraw': {
        const slot = activeSlot(payload.slotId);
        const mine = data.rr_jamvolunteers.filter(row => row._rr_slotid_value === payload.slotId && row._rr_contactid_value === user);
        if (mine.some(row => row.rr_jamvolunteerid === slot._rr_selectedvolunteerid_value)) slot._rr_selectedvolunteerid_value = null;
        data.rr_jamvolunteers = data.rr_jamvolunteers.filter(row => !mine.includes(row));
        break;
      }
      case 'knowledge':
        data.rr_jamknowledges = data.rr_jamknowledges.filter(row => row._rr_contactid_value !== user || row._rr_songroleid_value !== payload.songRoleId);
        if (payload.known) data.rr_jamknowledges.push({ rr_name: data.previewPeople.find(person => person.id === user)?.name || 'Player', _rr_contactid_value: user, _rr_songroleid_value: payload.songRoleId });
        break;
      case 'setPlayerKnowledge': {
        if (!hasRole(user, 'Administrators')) throw new Error('Only a Random Rockers administrator can manage song players.');
        find('rr_jamsongroles', 'rr_jamsongroleid', payload.songRoleId);
        const existing = data.rr_jamknowledges.filter(row => row._rr_contactid_value === payload.contactId && row._rr_songroleid_value === payload.songRoleId);
        if (payload.known && !existing.length) {
          const person = data.previewPeople.find(item => item.id === payload.contactId);
          if (!person || person.active === false || !person.name?.trim() || !person.roles?.includes('Jam participants'))
            throw new Error('Only active Jam participants with a name can be added.');
          data.rr_jamknowledges.push({ rr_name: person.name, _rr_contactid_value: person.id, _rr_songroleid_value: payload.songRoleId });
        }
        if (!payload.known) data.rr_jamknowledges = data.rr_jamknowledges.filter(row => !existing.includes(row));
        break;
      }
      case 'deleteJam': {
        if (!hasRole(user, 'Administrators')) throw new Error('Only a Random Rockers administrator can delete a jam.');
        find('rr_jams', 'rr_jamid', payload.jamId);
        const plays = new Set(data.rr_jamplaies.filter(item => item._rr_jamid_value === payload.jamId).map(item => item.rr_jamplayid));
        if (data.rr_jamplaies.some(item => plays.has(item.rr_jamplayid) && !item.rr_endedat))
          throw new Error('Stop the current song before deleting the jam.');
        const suggestions = new Set(data.rr_jamsuggestions.filter(item => item._rr_jamid_value === payload.jamId).map(item => item.rr_jamsuggestionid));
        const slots = new Set(data.rr_jamslots.filter(item => suggestions.has(item._rr_suggestionid_value)).map(item => item.rr_jamslotid));
        data.rr_jamplayplayers = data.rr_jamplayplayers.filter(item => !plays.has(item._rr_playid_value));
        data.rr_jamplaies = data.rr_jamplaies.filter(item => !plays.has(item.rr_jamplayid));
        data.rr_jamvolunteers = data.rr_jamvolunteers.filter(item => !slots.has(item._rr_slotid_value));
        data.rr_jamslots = data.rr_jamslots.filter(item => !slots.has(item.rr_jamslotid));
        data.rr_jamsuggestions = data.rr_jamsuggestions.filter(item => !suggestions.has(item.rr_jamsuggestionid));
        data.rr_jamparticipants = data.rr_jamparticipants.filter(item => item._rr_jamid_value !== payload.jamId);
        data.rr_jamlinks = data.rr_jamlinks.filter(item => item._rr_jamid_value !== payload.jamId);
        data.rr_jams = data.rr_jams.filter(item => item.rr_jamid !== payload.jamId);
        for (const id of suggestions) delete data.previewNotes[id];
        data.previewMessages = data.previewMessages.filter(item => item.jamId !== payload.jamId);
        syncConversations();
        break;
      }
      case 'deleteSong': {
        if (!hasRole(user, 'Administrators')) throw new Error('Only a Random Rockers administrator can delete a song.');
        find('rr_jamsongs', 'rr_jamsongid', payload.songId);
        const suggestions = new Set(data.rr_jamsuggestions.filter(item => item._rr_songid_value === payload.songId).map(item => item.rr_jamsuggestionid));
        if (data.rr_jamplaies.some(item => suggestions.has(item._rr_suggestionid_value) && !item.rr_endedat))
          throw new Error('End the song in every jam before deleting it.');
        const slots = new Set(data.rr_jamslots.filter(item => suggestions.has(item._rr_suggestionid_value)).map(item => item.rr_jamslotid));
        const plays = new Set(data.rr_jamplaies.filter(item => suggestions.has(item._rr_suggestionid_value)).map(item => item.rr_jamplayid));
        const roles = new Set(data.rr_jamsongroles.filter(item => item._rr_songid_value === payload.songId).map(item => item.rr_jamsongroleid));
        data.rr_jamplayplayers = data.rr_jamplayplayers.filter(item => !plays.has(item._rr_playid_value));
        data.rr_jamplaies = data.rr_jamplaies.filter(item => !plays.has(item.rr_jamplayid));
        data.rr_jamvolunteers = data.rr_jamvolunteers.filter(item => !slots.has(item._rr_slotid_value));
        data.rr_jamslots = data.rr_jamslots.filter(item => !slots.has(item.rr_jamslotid));
        data.rr_jamsuggestions = data.rr_jamsuggestions.filter(item => !suggestions.has(item.rr_jamsuggestionid));
        data.rr_jamknowledges = data.rr_jamknowledges.filter(item => !roles.has(item._rr_songroleid_value));
        data.rr_jamsongroles = data.rr_jamsongroles.filter(item => !roles.has(item.rr_jamsongroleid));
        data.rr_jamsonglinks = data.rr_jamsonglinks.filter(item => item._rr_songid_value !== payload.songId);
        data.rr_jamsongs = data.rr_jamsongs.filter(item => item.rr_jamsongid !== payload.songId);
        for (const id of suggestions) delete data.previewNotes[id];
        data.previewMessages = data.previewMessages.filter(item => !suggestions.has(item.suggestionId));
        syncConversations();
        break;
      }
      case 'editSong': {
        const song = find('rr_jamsongs', 'rr_jamsongid', payload.songId);
        const legacy = Object.hasOwn(payload, 'link') || Object.hasOwn(payload, 'expectedLink');
        if (legacy && (!Object.hasOwn(payload, 'link') || !Object.hasOwn(payload, 'expectedLink')))
          throw new Error('Song link and its previous value are required.');
        if ((legacy && (song.rr_link || '') !== payload.expectedLink) || (song.rr_durmins ?? '') !== payload.expectedDurationMinutes)
          throw new Error('Song details changed. Refresh and try again.');
        if (payload.link && !/^https?:\/\//i.test(payload.link)) throw new Error('Enter a valid HTTP or HTTPS link.');
        const duration = payload.durationMinutes === '' ? null : Number(payload.durationMinutes);
        if (duration !== null && (!Number.isFinite(duration) || duration < 0 || duration > 1440)) throw new Error('Duration must be between 0 and 1440 minutes.');
        const hasNotes = Object.hasOwn(payload, 'note') || Object.hasOwn(payload, 'expectedNote');
        if (hasNotes) {
          if (!Object.hasOwn(payload, 'note') || !Object.hasOwn(payload, 'expectedNote')) throw new Error('Song notes and their previous value are required.');
          const suggestion = find('rr_jamsuggestions', 'rr_jamsuggestionid', payload.suggestionId);
          if (suggestion._rr_jamid_value !== payload.jamId || suggestion._rr_songid_value !== payload.songId)
            throw new Error('The song is not in this jam.');
          const member = data.rr_jamparticipants.find(item => item._rr_jamid_value === payload.jamId && item._rr_contactid_value === user);
          if (!member || !confirmedAttendance(member)) throw new Error('Only Going participants can edit notes.');
          if (String(payload.note ?? '').length > 4000 || String(payload.expectedNote ?? '').length > 4000) throw new Error('note is too long.');
          if ((data.previewNotes[payload.suggestionId] || '') !== payload.expectedNote) throw new Error('Notes changed. Close and reopen them before saving.');
          data.previewNotes[payload.suggestionId] = String(payload.note ?? '');
          syncConversations();
        }
        if (legacy) song.rr_link = payload.link;
        song.rr_durmins = duration;
        break;
      }
      case 'addSongLink':
      case 'editSongLink':
      case 'deleteSongLink':
      case 'addJamLink':
      case 'editJamLink':
      case 'deleteJamLink': {
        const jamLink = action.endsWith('JamLink'), adding = action.startsWith('add'), deleting = action.startsWith('delete');
        const table = jamLink ? 'rr_jamlinks' : 'rr_jamsonglinks', primary = jamLink ? 'rr_jamlinkid' : 'rr_jamsonglinkid';
        if (jamLink) { find('rr_jams', 'rr_jamid', payload.jamId); requireJamAdmin(payload.jamId); }
        let link;
        if (!adding) {
          link = find(table, primary, payload.linkId);
          if (jamLink && link._rr_jamid_value !== payload.jamId) throw new Error('The link is not in this jam.');
          if (link.rr_name !== payload.expectedText || link.rr_url !== payload.expectedUrl)
            throw new Error('Link changed. Refresh and try again.');
        }
        if (deleting) {
          data[table] = data[table].filter(item => item !== link);
          break;
        }
        const text = String(payload.text || '').trim(), url = String(payload.url || '').trim();
        if (!text || text.length > 200 || !url || url.length > 2048) throw new Error('Enter link text and a URL.');
        let parsed;
        try { parsed = new URL(url); } catch (_) {}
        if (!parsed || /\s/.test(url) || !parsed.hostname || !['http:', 'https:'].includes(parsed.protocol))
          throw new Error('Enter a valid HTTP or HTTPS link.');
        if (adding) {
          if (!jamLink) find('rr_jamsongs', 'rr_jamsongid', payload.songId);
          data[table].push({ [primary]: id(), rr_name: text, rr_url: url,
            [jamLink ? '_rr_jamid_value' : '_rr_songid_value']: jamLink ? payload.jamId : payload.songId });
        } else { link.rr_name = text; link.rr_url = url; }
        break;
      }
      case 'saveNote':
        window.jamPreviewFeatures.saveNote(payload.jamId, payload.suggestionId, payload.note, payload.expectedNote);
        syncConversations();
        break;
      case 'postMessage':
        window.jamPreviewFeatures.postMessage(payload.jamId, payload.suggestionId, payload.message);
        syncConversations();
        break;
      case 'addSong': addSong(payload); break;
      case 'setSongRoleRules': {
        const song = find('rr_jamsongs', 'rr_jamsongid', payload.songId);
        if (!Object.hasOwn(payload, 'rules') || !Object.hasOwn(payload, 'expectedRules')) throw new Error('Role rules and their previous value are required.');
        if ((song.rr_rolerules || '') !== payload.expectedRules) throw new Error('Role rules changed. Refresh and try again.');
        let rules;
        try { rules = JSON.parse(payload.rules); } catch (_) { throw new Error('Invalid role rules.'); }
        if (typeof payload.rules !== 'string' || payload.rules.length > 10000 || !Array.isArray(rules) || rules.length > 100) throw new Error('Invalid role rules.');
        const names = new Set(data.rr_jamsongroles.filter(role => role._rr_songid_value === song.rr_jamsongid)
          .map(role => (role.rr_role || '').trim().toLowerCase()));
        const pairs = new Set();
        for (const rule of rules) {
          if (!rule || typeof rule !== 'object' || Object.keys(rule).length !== 3 || typeof rule.a !== 'string' || typeof rule.b !== 'string' ||
              rule.a.trim().length > 100 || rule.b.trim().length > 100 || !['allow', 'deny'].includes(rule.mode)) throw new Error('Invalid role rules.');
          const a = rule.a.trim().toLowerCase(), b = rule.b.trim().toLowerCase();
          if (!a || !b || a === b || !names.has(a) || !names.has(b)) throw new Error('Invalid role rules.');
          const pair = JSON.stringify([a, b].sort());
          if (pairs.has(pair)) throw new Error('Duplicate role rules.');
          pairs.add(pair);
        }
        song.rr_rolerules = payload.rules;
        break;
      }
      case 'suggestNewSong': suggest(payload.jamId, addSong(payload).rr_jamsongid); break;
      case 'suggest': suggest(payload.jamId, payload.songId); break;
      case 'addSongRole': songRole(payload.songId, payload.role.trim()); break;
      case 'deleteSongRole': {
        if (!hasRole(user, 'Administrators')) throw new Error('Only a Random Rockers administrator can remove song parts.');
        if (!Object.hasOwn(payload, 'expectedRole')) throw new Error('The previous part name is required.');
        const song = find('rr_jamsongs', 'rr_jamsongid', payload.songId);
        const role = find('rr_jamsongroles', 'rr_jamsongroleid', payload.songRoleId);
        const name = role.rr_role || '';
        if (role._rr_songid_value !== payload.songId || name !== payload.expectedRole) throw new Error('The song part changed. Refresh and try again.');
        const sameName = data.rr_jamsongroles.some(item => item !== role && item._rr_songid_value === payload.songId &&
          (item.rr_role || '').trim().toLowerCase() === name.trim().toLowerCase());
        if (!sameName && name.trim() && song.rr_rolerules) {
          const invalid = () => { throw new Error('Song part compatibility settings are invalid. Clear them before removing a part.'); };
          let rules;
          try { rules = JSON.parse(song.rr_rolerules); } catch (_) { invalid(); }
          if (song.rr_rolerules.length > 10000 || !Array.isArray(rules) || rules.length > 100) invalid();
          const pairs = new Set();
          for (const rule of rules) {
            if (!rule || typeof rule !== 'object' || Object.keys(rule).length !== 3 || typeof rule.a !== 'string' || typeof rule.b !== 'string' ||
                typeof rule.mode !== 'string' || !['allow', 'deny'].includes(rule.mode)) invalid();
            const a = rule.a.trim().toLowerCase(), b = rule.b.trim().toLowerCase();
            const pair = JSON.stringify([a, b].sort());
            if (!a || !b || a.length > 100 || b.length > 100 || a === b || pairs.has(pair)) invalid();
            pairs.add(pair);
          }
          const retained = rules.filter(rule => rule.a.trim().toLowerCase() !== name.trim().toLowerCase() && rule.b.trim().toLowerCase() !== name.trim().toLowerCase());
          if (retained.length !== rules.length) song.rr_rolerules = JSON.stringify(retained);
        }
        data.rr_jamknowledges = data.rr_jamknowledges.filter(item => item._rr_songroleid_value !== role.rr_jamsongroleid);
        data.rr_jamsongroles = data.rr_jamsongroles.filter(item => item !== role);
        break;
      }
      case 'addSlot': {
        const suggestion = activeSuggestion(payload.suggestionId);
        songRole(suggestion._rr_songid_value, payload.role.trim());
        data.rr_jamslots.push({ rr_jamslotid: id(), rr_role: payload.role.trim(), _rr_suggestionid_value: payload.suggestionId });
        break;
      }
      case 'deleteSlot':
        activeSlot(payload.slotId);
        if (data.rr_jamvolunteers.some(row => row._rr_slotid_value === payload.slotId)) throw new Error('Remove the volunteers before deleting this role.');
        data.rr_jamslots = data.rr_jamslots.filter(row => row.rr_jamslotid !== payload.slotId);
        break;
      case 'assign': {
        const slot = activeSlot(payload.slotId), suggestion = activeSuggestion(slot._rr_suggestionid_value), jamId = suggestion._rr_jamid_value;
        requireJamAdmin(jamId);
        if (data.rr_jamplaies.some(play => play._rr_suggestionid_value === suggestion.rr_jamsuggestionid && !play.rr_endedat))
          throw new Error('Roles cannot change while this song is in progress.');
        if (payload.volunteerId) {
          const volunteer = find('rr_jamvolunteers', 'rr_jamvolunteerid', payload.volunteerId);
          if (volunteer._rr_slotid_value !== slot.rr_jamslotid) throw new Error('Select a volunteer for this role.');
          if (!data.rr_jamparticipants.some(person => person._rr_jamid_value === jamId && person._rr_contactid_value === volunteer._rr_contactid_value &&
              confirmedAttendance(person))) throw new Error('Only a player marked Going can be selected.');
        }
        slot._rr_selectedvolunteerid_value = payload.volunteerId || null;
        break;
      }
      case 'assignParticipant': {
        const slot = activeSlot(payload.slotId), suggestion = activeSuggestion(slot._rr_suggestionid_value), jamId = suggestion._rr_jamid_value;
        requireJamAdmin(jamId);
        if (data.rr_jamplaies.some(play => play._rr_suggestionid_value === suggestion.rr_jamsuggestionid && !play.rr_endedat))
          throw new Error('Roles cannot change while this song is in progress.');
        const people = data.rr_jamparticipants.filter(person => person._rr_jamid_value === jamId && person._rr_contactid_value === payload.contactId);
        if (people.length > 1) throw new Error('Duplicate jam participants require administrator attention.');
        const person = people[0];
        if (!person || !confirmedAttendance(person)) throw new Error('Only a player marked Going can be selected.');
        const volunteers = data.rr_jamvolunteers.filter(item => item._rr_slotid_value === slot.rr_jamslotid && item._rr_contactid_value === payload.contactId);
        if (volunteers.length > 1) throw new Error('Duplicate role sign-ups require administrator attention.');
        let volunteer = volunteers[0];
        if (!volunteer) {
          volunteer = { rr_jamvolunteerid: id(), rr_playername: person.rr_playername || 'Player',
            _rr_contactid_value: payload.contactId, _rr_slotid_value: slot.rr_jamslotid };
          data.rr_jamvolunteers.push(volunteer);
        }
        slot._rr_selectedvolunteerid_value = volunteer.rr_jamvolunteerid;
        break;
      }
      case 'assignPlayedRole': {
        const slot = find('rr_jamslots', 'rr_jamslotid', payload.slotId);
        const suggestion = find('rr_jamsuggestions', 'rr_jamsuggestionid', slot._rr_suggestionid_value);
        requireJamAdmin(suggestion._rr_jamid_value);
        if (suggestion.rr_isremoved) throw new Error('Restore the song before changing its roles.');
        const plays = data.rr_jamplaies.filter(item => item._rr_suggestionid_value === suggestion.rr_jamsuggestionid)
          .sort((a, b) => new Date(b.rr_startedat).getTime() - new Date(a.rr_startedat).getTime() || a.rr_jamplayid.localeCompare(b.rr_jamplayid));
        const play = plays.find(item => !item.rr_endedat) || plays[0];
        if (!play || play.rr_jamplayid !== payload.playId) throw new Error('The song play changed. Refresh and try again.');
        if ((slot._rr_selectedvolunteerid_value || '') !== (payload.expectedVolunteerId || '')) throw new Error('The role changed. Refresh and try again.');
        const records = data.rr_jamplayplayers.filter(item => item._rr_playid_value === play.rr_jamplayid);
        const recorded = records.map(item => item._rr_contactid_value);
        if (recorded.some(value => !value) || new Set(recorded).size !== recorded.length) throw new Error('The play has invalid player records; contact an administrator.');
        if (!Array.isArray(payload.expectedPlayerIds) || new Set(payload.expectedPlayerIds).size !== payload.expectedPlayerIds.length ||
            recorded.length !== payload.expectedPlayerIds.length || recorded.some(value => !payload.expectedPlayerIds.includes(value)))
          throw new Error('Play statistics changed. Refresh and try again.');
        const old = slot._rr_selectedvolunteerid_value ? find('rr_jamvolunteers', 'rr_jamvolunteerid', slot._rr_selectedvolunteerid_value) : null;
        if (old && old._rr_slotid_value !== slot.rr_jamslotid) throw new Error('The selected performer does not belong to this role.');
        const person = payload.contactId ? data.rr_jamparticipants.filter(item => item._rr_jamid_value === suggestion._rr_jamid_value && item._rr_contactid_value === payload.contactId) : [];
        if (payload.contactId && person.length !== 1) throw new Error('Select a participant in this jam.');
        const matches = data.rr_jamvolunteers.filter(item => item._rr_slotid_value === slot.rr_jamslotid && item._rr_contactid_value === payload.contactId);
        if (matches.length > 1) throw new Error('Duplicate role sign-ups require administrator attention.');
        let selected = payload.contactId ? matches[0] : null;
        if (payload.contactId && !selected) {
          selected = { rr_jamvolunteerid: id(), rr_playername: person[0].rr_playername || 'Player',
            _rr_contactid_value: payload.contactId, _rr_slotid_value: slot.rr_jamslotid };
          data.rr_jamvolunteers.push(selected);
        }
        const oldStillSelected = old && data.rr_jamslots.some(item => item._rr_suggestionid_value === suggestion.rr_jamsuggestionid &&
          item.rr_jamslotid !== slot.rr_jamslotid && data.rr_jamvolunteers.some(volunteer =>
            volunteer.rr_jamvolunteerid === item._rr_selectedvolunteerid_value && volunteer._rr_contactid_value === old._rr_contactid_value));
        slot._rr_selectedvolunteerid_value = selected?.rr_jamvolunteerid || null;
        if (old && old._rr_contactid_value !== payload.contactId && !oldStillSelected)
          data.rr_jamplayplayers = data.rr_jamplayplayers.filter(item => item._rr_playid_value !== play.rr_jamplayid || item._rr_contactid_value !== old._rr_contactid_value);
        if (payload.contactId && !recorded.includes(payload.contactId)) data.rr_jamplayplayers.push({ rr_jamplayplayerid: id(),
          _rr_playid_value: play.rr_jamplayid, _rr_contactid_value: payload.contactId, rr_playername: person[0].rr_playername || 'Player' });
        break;
      }
      case 'setJamAdmin': {
        if (typeof payload.isAdmin !== 'boolean') throw new Error('Choose an administrator status.');
        const member = find('rr_jamparticipants', 'rr_jamparticipantid', payload.participantId);
        if (payload.isAdmin && !confirmedAttendance(member)) throw new Error('Jam administrators must be Going.');
        if (!payload.isAdmin && member.rr_isjamadmin && !data.rr_jamparticipants.some(item =>
          item._rr_jamid_value === member._rr_jamid_value && item.rr_jamparticipantid !== member.rr_jamparticipantid &&
          item.rr_isjamadmin && confirmedAttendance(item)))
          throw new Error('Assign another Going jam administrator before removing this role.');
        member.rr_isjamadmin = payload.isAdmin;
        break;
      }
      case 'setParticipationStatus': {
        const status = statusForJam(payload.jamId, payload.status);
        const member = data.rr_jamparticipants.find(item => item._rr_jamid_value === payload.jamId && item._rr_contactid_value === user);
        if (!member) {
          if (status !== 'DroppedOut') data.rr_jamparticipants.push({
            rr_jamparticipantid: id(), rr_playername: 'You', rr_isjamadmin: false,
            rr_participationstatus: status, _rr_jamid_value: payload.jamId, _rr_contactid_value: user
          });
          break;
        }
        updateParticipantStatus(member, payload.status);
        break;
      }
      case 'setParticipantStatus': {
        const member = find('rr_jamparticipants', 'rr_jamparticipantid', payload.participantId);
        requireJamAdmin(member._rr_jamid_value);
        updateParticipantStatus(member, payload.status);
        break;
      }
      case 'createJam': {
        const name = String(payload.name || '').trim(), start = new Date(payload.plannedStart);
        if (!name || !Number.isFinite(start.getTime())) throw new Error('Enter a jam name and planned start.');
        const description = String(payload.description || '');
        if (description.length > 4000) throw new Error('description is too long.');
        const jam = id();
        data.rr_jams.push({ rr_jamid: jam, rr_name: name, rr_plannedstart: start.toISOString(), rr_jamstatus: 'Planned', rr_description: description });
        data.rr_jamparticipants.push({ rr_jamparticipantid: id(), rr_playername: 'You', rr_isjamadmin: true,
          rr_participationstatus: 'Going', _rr_jamid_value: jam, _rr_contactid_value: user });
        break;
      }
      case 'editJamDetails': {
        const jam = find('rr_jams', 'rr_jamid', payload.jamId);
        requireJamAdmin(jam.rr_jamid);
        const rename = Object.prototype.hasOwnProperty.call(payload, 'name');
        const name = rename ? String(payload.name || '').trim() : null;
        if (rename && (!name || name.length > 200 || !Object.prototype.hasOwnProperty.call(payload, 'expectedName')))
          throw new Error('Enter a valid jam name.');
        const start = new Date(payload.plannedStart), description = String(payload.description || '');
        if (!payload.plannedStart || !Number.isFinite(start.getTime()) || description.length > 4000)
          throw new Error('Enter a valid planned start and description.');
        if ((jam.rr_plannedstart ? new Date(jam.rr_plannedstart).getTime() : null) !==
            (payload.expectedPlannedStart ? new Date(payload.expectedPlannedStart).getTime() : null) ||
            (jam.rr_description || '') !== (payload.expectedDescription || '') ||
            (rename && (jam.rr_name || '') !== payload.expectedName))
          throw new Error('Jam details changed. Refresh the page before saving.');
        jam.rr_plannedstart = start.toISOString(); jam.rr_description = description;
        if (rename) jam.rr_name = name;
        break;
      }
      case 'cancelJam': {
        const jam = find('rr_jams', 'rr_jamid', payload.jamId);
        if (jam.rr_jamstatus === 'Ended') throw new Error('An ended jam cannot be cancelled.');
        if (jam.rr_jamstatus !== 'Cancelled' && data.rr_jamplaies.some(play => play._rr_jamid_value === jam.rr_jamid && !play.rr_endedat))
          throw new Error('End the current song before cancelling the jam.');
        jam.rr_jamstatus = 'Cancelled';
        break;
      }
      case 'startJam': {
        const jam = find('rr_jams', 'rr_jamid', payload.jamId);
        if (jam.rr_jamstatus === 'Cancelled') throw new Error('A cancelled jam cannot be started.');
        if (jam.rr_jamstatus === 'Ended') throw new Error('An ended jam cannot be started.');
        if (jam.rr_startedat) throw new Error('This jam has already started.');
        jam.rr_startedat = new Date().toISOString();
        jam.rr_jamstatus = 'Started';
        break;
      }
      case 'endJam': {
        const jam = find('rr_jams', 'rr_jamid', payload.jamId);
        requireJamAdmin(jam.rr_jamid);
        if (jam.rr_jamstatus === 'Ended') { markParticipantsWent(jam.rr_jamid); break; }
        if (jam.rr_jamstatus === 'Cancelled') throw new Error('A cancelled jam cannot be ended.');
        if (!jam.rr_startedat) throw new Error('Start the jam first.');
        if (data.rr_jamplaies.some(play => play._rr_jamid_value === jam.rr_jamid && !play.rr_endedat))
          throw new Error('Stop the current song before ending the jam.');
        jam.rr_jamstatus = 'Ended';
        markParticipantsWent(jam.rr_jamid);
        break;
      }
      case 'startSong': {
        const suggestion = find('rr_jamsuggestions', 'rr_jamsuggestionid', payload.suggestionId);
        const jam = find('rr_jams', 'rr_jamid', suggestion._rr_jamid_value);
        const admin = participant(jam.rr_jamid, false);
        if (!admin.rr_isjamadmin) throw new Error('Only a jam administrator may do that.');
        if (jam.rr_jamstatus === 'Cancelled') throw new Error('A cancelled jam cannot be started.');
        if (jam.rr_jamstatus === 'Ended') throw new Error('An ended jam cannot be started.');
        if (suggestion.rr_isremoved) throw new Error('Restore the song before starting it.');
        if (!jam.rr_startedat) throw new Error('Start the jam first.');
        if (data.rr_jamplaies.some(play => play._rr_jamid_value === jam.rr_jamid && !play.rr_endedat))
          throw new Error('End the current song first.');
        if (data.rr_jamplaies.some(play => play._rr_suggestionid_value === suggestion.rr_jamsuggestionid))
          throw new Error('Use Replay song before playing this song again.');
        const selected = data.rr_jamslots.filter(slot => slot._rr_suggestionid_value === payload.suggestionId && slot._rr_selectedvolunteerid_value);
        const players = new Map();
        for (const slot of selected) {
          const volunteer = find('rr_jamvolunteers', 'rr_jamvolunteerid', slot._rr_selectedvolunteerid_value);
          const member = data.rr_jamparticipants.find(item => item._rr_jamid_value === jam.rr_jamid && item._rr_contactid_value === volunteer._rr_contactid_value);
          if (!member || (member.rr_participationstatus || 'Going') !== 'Going') throw new Error('Only players marked Going can perform a song.');
          players.set(volunteer._rr_contactid_value, volunteer.rr_playername || 'Player');
        }
        const song = find('rr_jamsongs', 'rr_jamsongid', suggestion._rr_songid_value), playId = id(), now = new Date();
        const previous = data.rr_jamplaies.filter(play => play._rr_jamid_value === jam.rr_jamid &&
          play.rr_startedat && Number.isFinite(Date.parse(play.rr_startedat)) && Date.parse(play.rr_startedat) <= now.getTime())
          .sort((a, b) => Date.parse(b.rr_startedat) - Date.parse(a.rr_startedat) ||
            String(a.rr_jamplayid).localeCompare(String(b.rr_jamplayid)))[0];
        if (previous && Date.parse(previous.rr_endedat) > now.getTime()) {
          const minutes = (now.getTime() - Date.parse(previous.rr_startedat)) / 60000;
          if (Math.round(minutes * 100) / 100 > 1440) throw new Error('Invalid previous song duration; ask an administrator to correct the timestamps.');
          previous.rr_endedat = now.toISOString(); previous.rr_durationmins = Math.round(minutes * 100) / 100;
          previous.rr_durationadjusted = true;
        }
        const ordered = data.rr_jamsuggestions.filter(item => item._rr_jamid_value === jam.rr_jamid && !item.rr_isremoved)
          .sort((a, b) => (a.rr_playorder || 0) - (b.rr_playorder || 0) || a.rr_jamsuggestionid.localeCompare(b.rr_jamsuggestionid));
        const played = new Set(data.rr_jamplaies.filter(item => item._rr_jamid_value === jam.rr_jamid).map(item => item._rr_suggestionid_value));
        const firstUnplayed = ordered.findIndex(item => !played.has(item.rr_jamsuggestionid));
        const songIndex = ordered.findIndex(item => item.rr_jamsuggestionid === suggestion.rr_jamsuggestionid);
        if (firstUnplayed >= 0 && songIndex > firstUnplayed) {
          ordered.splice(firstUnplayed, 0, ordered.splice(songIndex, 1)[0]);
          ordered.forEach((item, index) => { item.rr_playorder = index + 1; });
        }
        data.rr_jamplaies.push({
          rr_jamplayid: playId, rr_name: song.rr_name, rr_startedat: now.toISOString(),
          _rr_jamid_value: jam.rr_jamid, _rr_suggestionid_value: suggestion.rr_jamsuggestionid
        });
        for (const [player, name] of players) data.rr_jamplayplayers.push({
          rr_jamplayplayerid: id(), rr_playername: name, _rr_playid_value: playId, _rr_contactid_value: player
        });
        break;
      }
      case 'endSong': {
        const play = find('rr_jamplaies', 'rr_jamplayid', payload.playId);
        if (!participant(play._rr_jamid_value, false).rr_isjamadmin) throw new Error('Only a jam administrator may do that.');
        if (play.rr_endedat) throw new Error('This song is not in progress.');
        const now = new Date(), minutes = (now - new Date(play.rr_startedat)) / 60000;
        if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) throw new Error('Invalid song duration.');
        const suggestion = find('rr_jamsuggestions', 'rr_jamsuggestionid', play._rr_suggestionid_value);
        for (const slot of data.rr_jamslots.filter(item => item._rr_suggestionid_value === suggestion.rr_jamsuggestionid && item._rr_selectedvolunteerid_value)) {
          const volunteer = find('rr_jamvolunteers', 'rr_jamvolunteerid', slot._rr_selectedvolunteerid_value);
          const matches = data.rr_jamsongroles.filter(item => item._rr_songid_value === suggestion._rr_songid_value &&
            (item.rr_role || item.rr_name || '').toLowerCase() === (slot.rr_role || '').toLowerCase());
          if (matches.length > 1) throw new Error('Duplicate song roles require administrator attention.');
          const role = matches[0];
          if (!role) continue;
          if (!data.rr_jamknowledges.some(item => item._rr_contactid_value === volunteer._rr_contactid_value && item._rr_songroleid_value === role.rr_jamsongroleid))
            data.rr_jamknowledges.push({ _rr_contactid_value: volunteer._rr_contactid_value, _rr_songroleid_value: role.rr_jamsongroleid });
        }
        play.rr_endedat = now.toISOString(); play.rr_durationmins = Math.round(minutes * 100) / 100;
        play.rr_durationadjusted = false;
        break;
      }
      case 'editPlay': {
        const play = find('rr_jamplaies', 'rr_jamplayid', payload.playId);
        if (!participant(play._rr_jamid_value, false).rr_isjamadmin) throw new Error('Only a jam administrator may do that.');
        if (!play.rr_endedat) throw new Error('End the song before editing its play statistics.');
        const records = data.rr_jamplayplayers.filter(item => item._rr_playid_value === play.rr_jamplayid);
        const current = records.map(item => item._rr_contactid_value).sort();
        const expected = [...payload.expectedPlayerIds].sort(), players = [...payload.playerIds];
        if (new Date(play.rr_startedat).getTime() !== new Date(payload.expectedStartedAt).getTime() ||
            new Date(play.rr_endedat).getTime() !== new Date(payload.expectedEndedAt).getTime() ||
            (play.rr_durationmins ?? '') !== payload.expectedDurationMinutes ||
            JSON.stringify(current) !== JSON.stringify(expected))
          throw new Error('Play statistics changed. Refresh the page before saving.');
        if (new Set(players).size !== players.length || players.some(player => !current.includes(player) &&
          !data.rr_jamparticipants.some(item => item._rr_jamid_value === play._rr_jamid_value && item._rr_contactid_value === player)))
          throw new Error('Players must belong to this jam.');
        const start = new Date(payload.startedAt), duration = Number(payload.durationMinutes);
        if (!Number.isFinite(start.getTime()) || payload.durationMinutes === '' || !Number.isFinite(duration) || duration < 0 || duration > 1440)
          throw new Error('Enter a valid start and duration.');
        const rounded = Math.round(duration * 100) / 100, end = new Date(start.getTime() + rounded * 60000);
        if (!Number.isFinite(end.getTime())) throw new Error('The resulting end time is invalid.');
        play.rr_startedat = start.toISOString(); play.rr_endedat = end.toISOString();
        play.rr_durationmins = rounded; play.rr_durationadjusted = true;
        data.rr_jamplayplayers = data.rr_jamplayplayers.filter(item => item._rr_playid_value !== play.rr_jamplayid || players.includes(item._rr_contactid_value));
        for (const player of players.filter(item => !current.includes(item))) {
          const member = data.rr_jamparticipants.find(item => item._rr_jamid_value === play._rr_jamid_value && item._rr_contactid_value === player);
          data.rr_jamplayplayers.push({ rr_jamplayplayerid: id(), rr_playername: member.rr_playername || 'Player',
            _rr_playid_value: play.rr_jamplayid, _rr_contactid_value: player });
        }
        break;
      }
      case 'reorder': {
        const selected = find('rr_jamsuggestions', 'rr_jamsuggestionid', payload.suggestionId);
        const member = data.rr_jamparticipants.find(row => row._rr_jamid_value === selected._rr_jamid_value && row._rr_contactid_value === user);
        if (!member?.rr_isjamadmin || !confirmedAttendance(member))
          throw new Error('Only a jam administrator may reorder songs.');
        const ordered = data.rr_jamsuggestions.filter(row => row._rr_jamid_value === selected._rr_jamid_value && !row.rr_isremoved)
          .sort((a, b) => (a.rr_playorder || 0) - (b.rr_playorder || 0) || a.rr_jamsuggestionid.localeCompare(b.rr_jamsuggestionid));
        const position = ordered.indexOf(selected);
        if (Object.hasOwn(payload, 'targetSuggestionId')) {
          if (!['before', 'after'].includes(payload.position)) throw new Error('Invalid position.');
          if (!Array.isArray(payload.expectedOrder) || JSON.stringify(payload.expectedOrder) !== JSON.stringify(ordered.map(row => row.rr_jamsuggestionid)))
            throw new Error('Set list changed. Refresh and try again.');
          if (position < 0 || !ordered.some(row => row.rr_jamsuggestionid === payload.targetSuggestionId)) throw new Error('The song is not in this set list.');
          if (payload.targetSuggestionId === selected.rr_jamsuggestionid) break;
          ordered.splice(position, 1);
          const target = ordered.findIndex(row => row.rr_jamsuggestionid === payload.targetSuggestionId);
          ordered.splice(target + (payload.position === 'after' ? 1 : 0), 0, selected);
        } else {
          if (!['up', 'down'].includes(payload.direction)) throw new Error('Invalid direction.');
          const other = position + (payload.direction === 'up' ? -1 : 1);
          if (position < 0 || other < 0 || other >= ordered.length) break;
          [ordered[position], ordered[other]] = [ordered[other], ordered[position]];
        }
        ordered.forEach((row, i) => { row.rr_playorder = i + 1; });
        break;
      }
      case 'cloneSong': {
        const source = find('rr_jamsuggestions', 'rr_jamsuggestionid', payload.suggestionId);
        const jam = find('rr_jams', 'rr_jamid', source._rr_jamid_value);
        requireJamAdmin(jam.rr_jamid);
        if (!jam.rr_startedat || ['Cancelled', 'Ended'].includes(jam.rr_jamstatus)) throw new Error('The jam must be running to clone a song.');
        if (source.rr_isremoved) throw new Error('Restore the song before cloning it.');
        const plays = data.rr_jamplaies.filter(play => play._rr_suggestionid_value === source.rr_jamsuggestionid);
        if (plays.some(play => !play.rr_endedat)) throw new Error('Stop the song before cloning it.');
        if (!plays.length) throw new Error('This song has not been played.');
        const slots = data.rr_jamslots.filter(slot => slot._rr_suggestionid_value === source.rr_jamsuggestionid);
        for (const slot of slots) {
          if (slot._rr_selectedvolunteerid_value && !data.rr_jamvolunteers.some(volunteer =>
            volunteer._rr_slotid_value === slot.rr_jamslotid && volunteer.rr_jamvolunteerid === slot._rr_selectedvolunteerid_value))
            throw new Error('A selected volunteer is missing from this role.');
        }
        const clone = { rr_jamsuggestionid: id(), rr_name: source.rr_name, _rr_jamid_value: jam.rr_jamid,
          _rr_songid_value: source._rr_songid_value, rr_playorder: Math.max(0, ...data.rr_jamsuggestions
            .filter(item => item._rr_jamid_value === jam.rr_jamid).map(item => item.rr_playorder || 0)) + 1 };
        data.rr_jamsuggestions.push(clone);
        data.previewNotes[clone.rr_jamsuggestionid] = data.previewNotes[source.rr_jamsuggestionid] || source.rr_notes || '';
        for (const slot of slots) {
          const copy = { rr_jamslotid: id(), rr_name: slot.rr_name, rr_role: slot.rr_role, _rr_suggestionid_value: clone.rr_jamsuggestionid };
          data.rr_jamslots.push(copy);
          for (const volunteer of data.rr_jamvolunteers.filter(item => item._rr_slotid_value === slot.rr_jamslotid)) {
            const cloneVolunteer = { ...volunteer, rr_jamvolunteerid: id(), _rr_slotid_value: copy.rr_jamslotid };
            data.rr_jamvolunteers.push(cloneVolunteer);
            if (volunteer.rr_jamvolunteerid === slot._rr_selectedvolunteerid_value)
              copy._rr_selectedvolunteerid_value = cloneVolunteer.rr_jamvolunteerid;
          }
        }
        break;
      }
      case 'setSongRemoved': {
        const song = find('rr_jamsuggestions', 'rr_jamsuggestionid', payload.suggestionId);
        if (!participant(song._rr_jamid_value, true).rr_isjamadmin) throw new Error('Only a jam administrator may do that.');
        if (typeof payload.removed !== 'boolean') throw new Error('Choose whether the song is removed.');
        if (payload.removed && data.rr_jamplaies.some(play => play._rr_suggestionid_value === song.rr_jamsuggestionid && !play.rr_endedat))
          throw new Error('End the song before removing it.');
        if (payload.removed) {
          const reason = String(payload.reason || '');
          if (reason.length > 4000) throw new Error('reason is too long.');
          song.rr_removalreason = reason;
        } else song.rr_removalreason = null;
        if (!payload.removed && song.rr_isremoved)
          song.rr_playorder = Math.max(...data.rr_jamsuggestions.filter(row => row._rr_jamid_value === song._rr_jamid_value).map(row => row.rr_playorder || 0)) + 1;
        song.rr_isremoved = payload.removed;
        break;
      }
      default: throw new Error('This action is not simulated in the local preview.');
    }
    const timestamp = new Date().toISOString();
    for (const table of auditTables) for (const row of data[table]) {
      const created = !before.has(row);
      if (!created && before.get(row) === JSON.stringify(row)) continue;
      stampPreview(row, created, timestamp);
    }
    save();
  }

  window.shell = { getTokenDeferred: () => ({
    done(callback) { callback('local-preview'); return this; },
    fail() { return this; }
  }) };
  const commandResults = new Map();
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, window.location.href);
    const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json', ...headers }
    });
    if (url.origin !== window.location.origin) return json({ error: { message: 'Network access is disabled in this preview.' } }, 403);
    if (url.pathname === '/_api/serverlogics/jam-live-read') {
      const table = url.searchParams.get('table');
      if (!table?.startsWith('rr_') || !Object.hasOwn(data, table) || !Array.isArray(data[table]))
        return json({ error: { message: 'Unknown sample table.' } }, 404);
      const jamId = url.searchParams.get('jamId');
      let value = data[table];
      if (jamId) {
        const same = (left, right) => String(left || '').toLowerCase() === String(right || '').toLowerCase();
        const suggestions = data.rr_jamsuggestions.filter(row => same(row._rr_jamid_value, jamId));
        const slots = data.rr_jamslots.filter(row => suggestions.some(item => same(item.rr_jamsuggestionid, row._rr_suggestionid_value)));
        const plays = data.rr_jamplaies.filter(row => same(row._rr_jamid_value, jamId));
        if (table === 'rr_jams') value = value.filter(row => same(row.rr_jamid, jamId));
        else if (['rr_jamlinks', 'rr_jamparticipants', 'rr_jamsuggestions', 'rr_jammessages', 'rr_jamplaies'].includes(table))
          value = value.filter(row => same(row._rr_jamid_value, jamId));
        else if (table === 'rr_jamslots') value = slots;
        else if (table === 'rr_jamvolunteers') value = value.filter(row => slots.some(slot => same(slot.rr_jamslotid, row._rr_slotid_value)));
        else if (table === 'rr_jamplayplayers') value = value.filter(row => plays.some(play => same(play.rr_jamplayid, row._rr_playid_value)));
        else return json({ success: true, data: JSON.stringify({ error: 'Invalid scoped table.', status: 400 }) });
      }
      return json({ success: true, data: JSON.stringify({ value, scope: jamId || '' }) });
    }
    if (url.pathname === '/_api/rr_jamcommands' && options.method === 'POST') {
      try {
        const request = JSON.parse(options.body);
        const result = act(request.rr_action, JSON.parse(request.rr_payload)) || { updated: true };
        const commandId = id(); commandResults.set(commandId, result);
        return new Response(null, { status: 201, headers: { entityid: commandId } });
      } catch (error) {
        return json({ error: { message: error.message } }, 400);
      }
    }
    const commandMatch = /^\/_api\/rr_jamcommands\(([^)]+)\)$/.exec(url.pathname);
    if (commandMatch && commandResults.has(commandMatch[1]))
      return json({ rr_result: JSON.stringify(commandResults.get(commandMatch[1])) });
    return json({ error: { message: 'This request is not simulated in the local preview.' } }, 404);
  };
  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('preview-reset').addEventListener('click', () => {
      data = initialData(); syncConversations(); save(); window.location.reload();
    });
  });
})();
