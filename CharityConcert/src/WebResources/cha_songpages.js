var CharitySongPages = (function () {
    "use strict";

    var roleTypes = [
        { value: 710880000, label: "Vocal" },
        { value: 710880001, label: "Guitar" },
        { value: 710880002, label: "Bass" },
        { value: 710880003, label: "Drums" },
        { value: 710880004, label: "Keys" }
    ];

    function guid(value) {
        var id = String(value || "").trim().replace(/^\{(.*)\}$/, "$1").toLowerCase();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
            throw new Error("A valid record ID is required. Ask an organizer to check Current Concert.");
        }
        return id;
    }

    async function retrieveAll(api, entity, options) {
        var rows = [];
        do {
            var result = await api.retrieveMultipleRecords(entity, options, 5000);
            rows = rows.concat(result.entities);
            options = result.nextLink ? result.nextLink.slice(result.nextLink.indexOf("?")) : null;
        } while (options);
        return rows;
    }

    function SongOrderUpdate(songId, order) {
        this.etn = "cha_song";
        this.id = guid(songId);
        this.payload = { cha_playorder: order };
    }

    SongOrderUpdate.prototype.getMetadata = function () {
        return { boundParameter: null, parameterTypes: {}, operationType: 2, operationName: "Update" };
    };

    function orderCell(document, songs, index, onSwap) {
        var song = songs[index];
        var cell = document.createElement("td");
        var position = document.createElement("span");
        position.id = "order-" + song.cha_songid;
        position.textContent = song.cha_playorder == null ? "Not assigned" : String(song.cha_playorder);
        cell.append(position);
        if (onSwap) {
            var buttons = document.createElement("span");
            buttons.className = "order-buttons";
            [-1, 1].forEach(function (offset) {
                var direction = offset < 0 ? "up" : "down";
                var neighbor = songs[index + offset];
                var button = document.createElement("button");
                button.type = "button";
                button.id = direction + "-" + song.cha_songid;
                button.textContent = offset < 0 ? "Up" : "Down";
                button.dataset.boundary = String(!neighbor);
                button.dataset.opposite = (offset < 0 ? "down" : "up") + "-" + song.cha_songid;
                button.disabled = !neighbor;
                button.setAttribute("aria-label", "Move " + (song.cha_title || "untitled song") + " " + direction);
                button.addEventListener("click", function () { if (neighbor) return onSwap(neighbor.cha_songid, button.id); });
                buttons.append(button);
            });
            cell.append(buttons);
        }
        return cell;
    }

    function createController(xrm) {
        var api = xrm.WebApi;
        var userId = guid(xrm.Utility.getGlobalContext().userSettings.userId);

        async function canAdminister() {
            var results = await Promise.all([
                xrm.Utility.getEntityMetadata("cha_songrole"),
                xrm.Utility.getGlobalContext().userSettings.getSecurityRolePrivilegesInfo()
            ]);
            var write = results[0].Privileges.find(function (privilege) { return privilege.PrivilegeType === 3; });
            return !!write && Object.keys(results[1]).some(function (key) {
                return guid(key) === guid(write.PrivilegeId);
            });
        }

        async function currentConcert() {
            var definitions = await retrieveAll(api, "environmentvariabledefinition",
                "?$select=defaultvalue&$filter=schemaname eq 'cha_CurrentConcert'" +
                "&$expand=environmentvariabledefinition_environmentvariablevalue($select=value)");
            if (definitions.length !== 1) throw new Error("An organizer must configure exactly one Current Concert setting.");
            var values = definitions[0].environmentvariabledefinition_environmentvariablevalue || [];
            if (values.length > 1) throw new Error("Current Concert has multiple values. Ask an organizer to keep just one.");
            var id = guid(values.length ? values[0].value : definitions[0].defaultvalue);
            var concert = await api.retrieveRecord("cha_concert", id, "?$select=cha_name,statecode");
            return { id: id, name: concert.cha_name, open: concert.statecode === 0 };
        }

        async function songRoles(concertId, selectedOnly) {
            return retrieveAll(api, "cha_songrole",
                "?$select=cha_songroleid,cha_name,_cha_songid_value,cha_roletype,_cha_finalperformerid_value" +
                "&$expand=cha_finalperformerid($select=fullname)&$filter=cha_songid/_cha_concertid_value eq " + concertId +
                " and cha_songid/statecode eq 0 and statecode eq 0" +
                (selectedOnly ? " and cha_songid/cha_selected eq true" : "") + "&$orderby=createdon,cha_songroleid");
        }

        async function timingSettings() {
            var definitions = await retrieveAll(api, "environmentvariabledefinition",
                "?$select=schemaname,defaultvalue&$filter=schemaname eq 'cha_StartTime' or schemaname eq 'cha_BandSwitchMins'" +
                "&$expand=environmentvariabledefinition_environmentvariablevalue($select=value)");
            var settings = {};
            function value(schema, label) {
                var matching = definitions.filter(function (definition) { return definition.schemaname === schema; });
                if (matching.length !== 1) throw new Error("Configure exactly one " + label + " environment variable.");
                var values = matching[0].environmentvariabledefinition_environmentvariablevalue || [];
                if (values.length > 1) throw new Error(label + " has multiple current values. Keep just one.");
                return values.length ? values[0].value : matching[0].defaultvalue;
            }
            try {
                settings.startTime = value("cha_StartTime", "StartTime");
                settings.bandSwitchMins = value("cha_BandSwitchMins", "BandSwitchMins");
            } catch (error) {
                settings.error = error.message;
            }
            return settings;
        }

        function orderUpdates(songs, firstId, secondId) {
            var ordered = CharitySetList.orderSongs(songs);
            var seen = new Set();
            var valid = ordered.every(function (song) {
                var order = song.cha_playorder;
                if (!Number.isInteger(order) || order < 1 || seen.has(order)) return false;
                seen.add(order);
                return true;
            });
            var positions = ordered.map(function (song, index) { return valid ? song.cha_playorder : index + 1; });
            if (firstId) {
                var first = ordered.findIndex(function (song) { return song.cha_songid === firstId; });
                var second = ordered.findIndex(function (song) { return song.cha_songid === secondId; });
                if (first < 0 || second < 0 || first === second) throw new Error("Choose two different songs from this list.");
                var previous = positions[first];
                positions[first] = positions[second];
                positions[second] = previous;
            }
            return ordered.map(function (song, index) {
                return song.cha_playorder === positions[index] ? null : new SongOrderUpdate(song.cha_songid, positions[index]);
            }).filter(Boolean);
        }

        async function saveOrder(songs, updates) {
            if (!updates.length) return;
            var responses = await api.online.executeMultiple([updates]);
            var failed = responses.find(function (response) { return !response.ok; });
            if (failed) {
                var reason = failed.statusText || "Unable to reorder songs. Refresh and try again.";
                try {
                    var body = await failed.json();
                    if (body.error && body.error.message) reason = body.error.message;
                } catch (ignore) {}
                throw new Error(reason);
            }
            updates.forEach(function (update) {
                songs.find(function (song) { return song.cha_songid === update.id; }).cha_playorder = update.payload.cha_playorder;
            });
        }

        async function load(admin) {
            if (admin && !await canAdminister()) {
                throw new Error("Song Administration requires the Charity Concert Organizer role (or equivalent Song Role write permissions).");
            }
            var concert = await currentConcert();
            var results = await Promise.all([
                retrieveAll(api, "cha_song", "?$select=cha_songid,cha_title,cha_artist,cha_selected,cha_playorder,cha_durmins&$filter=_cha_concertid_value eq " + concert.id +
                    " and statecode eq 0&$orderby=cha_title,cha_songid"),
                songRoles(concert.id, false),
                retrieveAll(api, "cha_rolevolunteer", "?$select=cha_rolevolunteerid,_cha_songroleid_value,_ownerid_value" +
                    "&$expand=owninguser($select=fullname,isdisabled)&$filter=cha_songroleid/cha_songid/_cha_concertid_value eq " + concert.id +
                    " and cha_songroleid/cha_songid/statecode eq 0 and cha_songroleid/statecode eq 0 and statecode eq 0" +
                    "&$orderby=cha_rolevolunteerid"),
                admin ? null : timingSettings()
            ]);
            if (admin && concert.open) await saveOrder(results[0], orderUpdates(results[0]));
            return { concert: concert, songs: results[0], roles: results[1], volunteers: results[2], userId: userId, settings: results[3] };
        }

        async function volunteer(roleId, checked) {
            roleId = guid(roleId);
            var existing = await retrieveAll(api, "cha_rolevolunteer", "?$select=cha_rolevolunteerid&$filter=_cha_songroleid_value eq " +
                roleId + " and _ownerid_value eq " + userId + " and statecode eq 0");
            if (checked && !existing.length) {
                await api.createRecord("cha_rolevolunteer", { "cha_songroleid@odata.bind": "/cha_songroles(" + roleId + ")" });
            } else if (!checked) {
                for (var entry of existing) await api.deleteRecord("cha_rolevolunteer", guid(entry.cha_rolevolunteerid));
            }
        }

        async function selectPerformer(roleId, volunteerId) {
            var data = { "cha_finalperformerid@odata.bind": volunteerId ? "/systemusers(" + guid(volunteerId) + ")" : null };
            await api.updateRecord("cha_songrole", guid(roleId), data);
        }

        async function initialize(state) {
            for (var song of state.songs) {
                var existing = state.roles.filter(function (role) { return role._cha_songid_value === song.cha_songid; });
                if (roleTypes.some(function (type) { return !existing.some(function (role) { return role.cha_roletype === type.value; }); })) {
                    await api.updateRecord("cha_song", guid(song.cha_songid), { cha_title: song.cha_title });
                }
            }
        }

        async function loadSetList() {
            var results = await Promise.all([
                currentConcert(),
                canAdminister(),
                timingSettings()
            ]);
            var concert = results[0];
            var data = await Promise.all([
                retrieveAll(api, "cha_song",
                    "?$select=cha_songid,cha_title,cha_artist,cha_durmins,cha_playorder" +
                    "&$filter=_cha_concertid_value eq " + concert.id +
                    " and cha_selected eq true and statecode eq 0&$orderby=cha_playorder,cha_title,cha_songid"),
                songRoles(concert.id, true)
            ]);
            if (results[1] && concert.open) await saveOrder(data[0], orderUpdates(data[0]));
            return { concert: concert, canEdit: results[1] && concert.open, settings: results[2], songs: data[0], roles: data[1] };
        }

        async function swapSongs(songs, firstId, secondId) {
            if (!await canAdminister()) throw new Error("Only a concert organizer can reorder songs.");
            await saveOrder(songs, orderUpdates(songs, guid(firstId), guid(secondId)));
        }

        async function setSelected(songId, selected) {
            if (!await canAdminister()) throw new Error("Only a concert organizer can change song selection.");
            if (typeof selected !== "boolean") throw new Error("Selected must be true or false.");
            await api.updateRecord("cha_song", guid(songId), { cha_selected: selected });
        }

        return { load: load, volunteer: volunteer, selectPerformer: selectPerformer, initialize: initialize,
            loadSetList: loadSetList, swapSongs: swapSongs, setSelected: setSelected };
    }

    async function start(document, xrm) {
        var admin = document.body.dataset.mode === "admin";
        var controller = createController(xrm);
        var state;
        var busy = true;
        var allowed = false;
        var status = document.getElementById("status");
        var container = document.getElementById("songs");
        var search = document.getElementById("search");
        var refresh = document.getElementById("refresh");
        var initialize = document.getElementById("initialize");

        function message(value, error) {
            status.textContent = value;
            status.className = error ? "error" : "";
            status.setAttribute("role", error ? "alert" : "status");
        }

        function controls() {
            refresh.disabled = busy;
            if (initialize) initialize.disabled = busy || !allowed;
            container.setAttribute("aria-busy", String(busy));
            container.querySelectorAll("input,select,button").forEach(function (control) {
                control.disabled = busy || !allowed || control.dataset.registrationLocked === "true" || control.dataset.boundary === "true";
            });
        }

        function element(name, text) {
            var node = document.createElement(name);
            if (text !== undefined) node.textContent = text;
            return node;
        }

        function render() {
            container.replaceChildren();
            if (!admin) document.getElementById("warnings").replaceChildren();
            if (!state) return;
            var ordered = CharitySetList.orderSongs(state.songs);
            var starts = new Map();
            if (!admin) {
                var schedule = CharitySetList.calculate(state.songs.filter(function (song) { return song.cha_selected === true; }), state.settings);
                schedule.rows.forEach(function (item) { starts.set(item.song.cha_songid, item.estStartTime); });
                ordered = schedule.rows.map(function (item) { return item.song; }).concat(
                    state.songs.filter(function (song) { return song.cha_selected !== true; }));
                schedule.warnings.forEach(function (warning) { document.getElementById("warnings").append(element("p", warning)); });
                document.getElementById("timing").textContent = "Estimated times are concert local. StartTime: " +
                    (state.settings.startTime || "not configured") + ". BandSwitchMins: " +
                    (state.settings.bandSwitchMins == null ? "not configured" : state.settings.bandSwitchMins) +
                    ". Refresh to pick up schedule changes.";
            }
            var needle = search.value.toLowerCase().trim();
            var songs = ordered.filter(function (song) {
                return ((song.cha_title || "") + " " + (song.cha_artist || "")).toLowerCase().includes(needle);
            });
            if (!songs.length) {
                container.append(element("p", state.songs.length ? "No songs match your search." : "No active songs in Current Concert yet."));
                return;
            }
            var table = element("table");
            var caption = element("caption", admin ? "Song selection, performance order, and final performers" :
                "Volunteers and selected performers by song and role");
            table.append(caption);
            var head = element("thead");
            var heading = element("tr");
            ["Song"].concat(admin ? ["Selected", "PlayOrder"] : ["PlayOrder", "EstStartTime", "DurMins"])
                .concat(roleTypes.map(function (type) { return type.label; })).forEach(function (text) {
                var cell = element("th", text);
                cell.scope = "col";
                heading.append(cell);
            });
            head.append(heading);
            table.append(head);
            var body = element("tbody");
            songs.forEach(function (song, index) {
                var row = element("tr");
                var title = element("th", song.cha_title || "Untitled song");
                title.scope = "row";
                var artist = element("span", song.cha_artist || "");
                artist.className = "artist";
                title.append(artist);
                row.append(title);
                if (admin) {
                    var selectionCell = element("td");
                    var selected = element("input");
                    selected.type = "checkbox";
                    selected.id = "selected-" + song.cha_songid;
                    selected.checked = song.cha_selected === true;
                    selected.setAttribute("aria-label", "Select " + (song.cha_title || "untitled song") + " for the concert");
                    selected.addEventListener("change", function () {
                        var checked = selected.checked;
                        return mutate(function () { return controller.setSelected(song.cha_songid, checked); },
                            "Song selection saved.", selected.id);
                    });
                    selectionCell.append(selected);
                    var ordering = orderCell(document, songs, index, function (neighborId, focusId) {
                        return mutate(function () { return controller.swapSongs(state.songs, song.cha_songid, neighborId); },
                            "Song order saved.", focusId);
                    });
                    row.append(selectionCell, ordering);
                } else {
                    row.append(element("td", song.cha_playorder == null ? "Not assigned" : String(song.cha_playorder)),
                        element("td", song.cha_selected === true ? starts.get(song.cha_songid) || "Not available" : "Not in set list"),
                        element("td", song.cha_durmins == null ? "Not set" : String(song.cha_durmins)));
                }
                roleTypes.forEach(function (type) {
                    var cell = element("td");
                    var slots = state.roles.filter(function (role) {
                        return role._cha_songid_value === song.cha_songid && role.cha_roletype === type.value;
                    });
                    if (!slots.length) cell.textContent = "Not set up";
                    slots.forEach(function (role, index) {
                        var block = element("div");
                        block.className = "role-slot";
                        var label = element("label");
                        var id = "role-" + role.cha_songroleid;
                        label.htmlFor = id;
                        var labelText = type.label + (slots.length > 1 ? " " + (index + 1) : "");
                        var volunteers = state.volunteers.filter(function (entry) { return entry._cha_songroleid_value === role.cha_songroleid; });
                        var control;
                        if (admin) {
                            label.textContent = labelText;
                            control = element("select");
                            var none = element("option", volunteers.length ? "Not selected" : "No volunteers");
                            none.value = "";
                            control.append(none);
                            var seen = new Set();
                            volunteers.filter(function (entry) { return entry.owninguser && !entry.owninguser.isdisabled; })
                                .sort(function (a, b) { return (a.owninguser.fullname || "").localeCompare(b.owninguser.fullname || ""); })
                                .forEach(function (entry) {
                                    if (seen.has(entry._ownerid_value)) return;
                                    seen.add(entry._ownerid_value);
                                    var option = element("option", entry.owninguser.fullname || "Volunteer " + entry._ownerid_value);
                                    option.value = entry._ownerid_value;
                                    control.append(option);
                                });
                            if (role._cha_finalperformerid_value && !seen.has(role._cha_finalperformerid_value)) {
                                var unavailable = element("option", "Previously selected performer (no longer eligible)");
                                unavailable.value = role._cha_finalperformerid_value;
                                unavailable.disabled = true;
                                control.append(unavailable);
                            }
                            control.value = role._cha_finalperformerid_value || "";
                            control.addEventListener("change", function () {
                                var value = control.value;
                                return mutate(function () { return controller.selectPerformer(role.cha_songroleid, value); }, "Performer selection saved.", id);
                            });
                            block.append(label, control);
                        } else {
                            control = element("input");
                            control.type = "checkbox";
                            control.checked = volunteers.some(function (entry) { return entry._ownerid_value === state.userId; });
                            control.dataset.registrationLocked = String(!!role._cha_finalperformerid_value && !control.checked);
                            if (control.dataset.registrationLocked === "true") {
                                control.title = "A performer is selected. Existing volunteers can still withdraw.";
                            }
                            control.addEventListener("change", function () {
                                var checked = control.checked;
                                return mutate(function () { return controller.volunteer(role.cha_songroleid, checked); },
                                    checked ? "You are now a possible volunteer for this role." :
                                        "Volunteering withdrawn. If you were selected, that selection was cleared.", id);
                            });
                            label.append(control, element("span", labelText));
                            block.append(label);
                            var list = element("ul");
                            list.className = "volunteer-list";
                            list.id = "volunteers-" + role.cha_songroleid;
                            list.setAttribute("aria-label", labelText + " volunteers for " + (song.cha_title || "untitled song"));
                            control.setAttribute("aria-describedby", list.id);
                            var listed = new Set();
                            volunteers.slice().sort(function (a, b) {
                                return ((a.owninguser && a.owninguser.fullname) || "").localeCompare(
                                    (b.owninguser && b.owninguser.fullname) || "");
                            }).forEach(function (entry) {
                                if (listed.has(entry._ownerid_value)) return;
                                listed.add(entry._ownerid_value);
                                var chosen = entry._ownerid_value === role._cha_finalperformerid_value;
                                var name = (entry.owninguser && entry.owninguser.fullname) ||
                                    entry["_ownerid_value@OData.Community.Display.V1.FormattedValue"] || "Volunteer (name unavailable)";
                                var item = element("li", name + (chosen ? " (Selected)" : ""));
                                if (chosen) item.className = "volunteer-selected";
                                list.append(item);
                            });
                            if (role._cha_finalperformerid_value && !listed.has(role._cha_finalperformerid_value)) {
                                var performer = (role.cha_finalperformerid && role.cha_finalperformerid.fullname) ||
                                    role["_cha_finalperformerid_value@OData.Community.Display.V1.FormattedValue"] ||
                                    "Performer (name unavailable)";
                                var previous = element("li", performer + " (Selected; no longer registered)");
                                previous.className = "volunteer-selected";
                                list.append(previous);
                            }
                            if (!list.children.length) list.append(element("li", "No volunteers yet."));
                            block.append(list);
                        }
                        control.id = id;
                        control.setAttribute("aria-label", song.cha_title + ": " + labelText);
                        cell.append(block);
                    });
                    row.append(cell);
                });
                body.append(row);
            });
            table.append(body);
            container.append(table);
            controls();
        }

        async function reload() {
            state = await controller.load(admin);
            allowed = state.concert.open;
            document.getElementById("concert").textContent = "Current Concert: " + state.concert.name +
                (allowed ? "" : " (finalized - read only)");
            render();
        }

        async function mutate(operation, success, focusId) {
            if (busy) return;
            busy = true;
            controls();
            message("Saving...");
            var error;
            try { await operation(); } catch (failure) { error = failure; }
            try { await reload(); } catch (failure) {
                error = error || failure;
                state = null;
                allowed = false;
                render();
            }
            busy = false;
            controls();
            message(error ? error.message || "The change could not be saved. Refresh and try again." : success, !!error);
            var focus = focusId && document.getElementById(focusId);
            if (focus && focus.disabled && focus.dataset.opposite) focus = document.getElementById(focus.dataset.opposite);
            if (focus) focus.focus();
        }

        search.addEventListener("input", render);
        refresh.addEventListener("click", function () { return mutate(async function () {}, "Songs refreshed."); });
        if (initialize) initialize.addEventListener("click", function () {
            return mutate(function () { return controller.initialize(state); }, "Missing standard roles added. Existing slots and volunteers were preserved.");
        });
        controls();
        message("Loading songs...");
        try {
            await reload();
            message(state.concert.open ? "Changes save automatically." : "An organizer must reopen this concert before changes can be made.");
        } catch (error) {
            message(error.message || "Unable to load songs.", true);
        }
        busy = false;
        controls();
    }

    if (typeof window !== "undefined") {
        window.addEventListener("DOMContentLoaded", function () {
            if (window.document.body.dataset.mode === "setlist") return;
            Promise.resolve().then(function () { return start(window.document, window.parent.Xrm); }).catch(function (error) {
                var status = window.document.getElementById("status");
                status.textContent = error.message || "Open this page inside the Charity Concert app.";
                status.setAttribute("role", "alert");
            });
        });
    }

    return { createController: createController, start: start, roleTypes: roleTypes, orderCell: orderCell };
}());
