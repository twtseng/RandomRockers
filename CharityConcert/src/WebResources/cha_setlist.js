var CharitySetList = (function () {
    "use strict";

    function milliseconds(value) {
        if (value === null || value === undefined || String(value).trim() === "") return null;
        var text = String(value).trim();
        if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
        var result = Math.round(Number(text) * 60000);
        return Number.isSafeInteger(result) ? result : null;
    }

    function clock(milliseconds) {
        var seconds = Math.round(milliseconds / 1000);
        var days = Math.floor(seconds / 86400);
        var time = seconds % 86400;
        var display = [Math.floor(time / 3600), Math.floor(time / 60) % 60, time % 60]
            .map(function (value) { return String(value).padStart(2, "0"); }).join(":");
        return display + (days ? " (+" + days + (days === 1 ? " day)" : " days)") : "");
    }

    function position(song) {
        return Number.isInteger(song.cha_playorder) && song.cha_playorder > 0 ? song.cha_playorder : Infinity;
    }

    function orderSongs(songs) {
        return songs.slice().sort(function (a, b) {
            return position(a) - position(b) ||
                String(a.cha_title || "").localeCompare(String(b.cha_title || "")) ||
                String(a.cha_songid).localeCompare(String(b.cha_songid));
        });
    }

    function calculate(songs, settings) {
        var warnings = [];
        var seen = new Set();
        var ordered = true;
        var rows = orderSongs(songs).map(function (song) {
            var order = position(song);
            if (order === Infinity || seen.has(order)) ordered = false;
            seen.add(order);
            return { song: song, estStartTime: null };
        });
        var start = String(settings.startTime || "").trim();
        var switchTime = milliseconds(settings.bandSwitchMins);
        var cursor = null;
        if (settings.error) {
            warnings.push(settings.error);
        } else if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) {
            warnings.push("Configure StartTime as concert-local HH:mm, for example 19:30.");
        } else if (switchTime === null) {
            warnings.push("BandSwitchMins must be nonnegative minutes with up to two decimal places.");
        } else {
            cursor = (Number(start.slice(0, 2)) * 60 + Number(start.slice(3))) * 60000;
        }
        if (!ordered) {
            warnings.push("An organizer must open Song Administration or Concert Set List to initialize distinct positive PlayOrder values before estimating start times. Gaps are allowed.");
            cursor = null;
        }
        rows.forEach(function (row, index) {
            if (cursor !== null) row.estStartTime = clock(cursor);
            var duration = milliseconds(row.song.cha_durmins);
            if (duration === null) {
                warnings.push("Set DurMins for " + (row.song.cha_title || "the untitled song") +
                    "; later start times cannot be estimated without it.");
                cursor = null;
            } else if (cursor !== null && index < rows.length - 1) {
                var next = cursor + duration + switchTime;
                if (!Number.isSafeInteger(next)) {
                    warnings.push("The schedule is too long to estimate reliably.");
                    cursor = null;
                } else {
                    cursor = next;
                }
            }
        });
        return { rows: rows, warnings: warnings };
    }

    async function start(document, xrm) {
        var controller = CharitySongPages.createController(xrm);
        var state;
        var busy = true;
        var container = document.getElementById("setlist");
        var status = document.getElementById("status");
        var refresh = document.getElementById("refresh");

        function element(name, text) {
            var node = document.createElement(name);
            if (text !== undefined) node.textContent = text;
            return node;
        }

        function controls() {
            refresh.disabled = busy;
            container.setAttribute("aria-busy", String(busy));
            container.querySelectorAll("button").forEach(function (button) {
                button.disabled = busy || !state || !state.canEdit || button.dataset.boundary === "true";
            });
        }

        function message(text, error) {
            status.textContent = text;
            status.className = error ? "error" : "";
            status.setAttribute("role", error ? "alert" : "status");
        }

        function render() {
            container.replaceChildren();
            var warnings = document.getElementById("warnings");
            warnings.replaceChildren();
            if (!state) return;
            var schedule = calculate(state.songs, state.settings);
            schedule.warnings.forEach(function (warning) { warnings.append(element("p", warning)); });
            document.getElementById("concert").textContent = "Current Concert: " + state.concert.name +
                (state.concert.open ? "" : " (finalized - read only)");
            document.getElementById("timing").textContent = "StartTime: " + (state.settings.startTime || "not configured") +
                " (concert local). BandSwitchMins: " +
                (state.settings.bandSwitchMins == null ? "not configured" : state.settings.bandSwitchMins) +
                ". Refresh to pick up changes.";
            if (!schedule.rows.length) {
                container.append(element("p", "No selected songs in Current Concert. An organizer can select songs from the Songs view."));
                return;
            }
            var table = element("table");
            table.append(element("caption", "Concert set list in performance order"));
            var head = element("thead");
            var heading = element("tr");
            ["PlayOrder", "Song", "Artist", "DurMins", "EstStartTime"].concat(
                CharitySongPages.roleTypes.map(function (type) { return type.label; })).forEach(function (text) {
                var cell = element("th", text);
                cell.scope = "col";
                heading.append(cell);
            });
            head.append(heading);
            table.append(head);
            var body = element("tbody");
            var songs = schedule.rows.map(function (item) { return item.song; });
            schedule.rows.forEach(function (item, index) {
                var song = item.song;
                var row = element("tr");
                var order = CharitySongPages.orderCell(document, songs, index, state.canEdit ? function (neighborId, focusId) {
                    return mutate(function () { return controller.swapSongs(state.songs, song.cha_songid, neighborId); },
                        "Song order saved.", focusId);
                } : null);
                var title = element("th", song.cha_title || "Untitled song");
                title.scope = "row";
                row.append(order, title, element("td", song.cha_artist || ""),
                    element("td", song.cha_durmins == null ? "Not set" : String(song.cha_durmins)),
                    element("td", item.estStartTime || "Not available"));
                CharitySongPages.roleTypes.forEach(function (type) {
                    var cell = element("td");
                    var slots = state.roles.filter(function (role) {
                        return role._cha_songid_value === song.cha_songid && role.cha_roletype === type.value;
                    });
                    if (!slots.length) cell.textContent = "Not set up";
                    slots.forEach(function (role, index) {
                        var name = "Not selected";
                        if (role._cha_finalperformerid_value) {
                            name = (role.cha_finalperformerid && role.cha_finalperformerid.fullname) ||
                                role["_cha_finalperformerid_value@OData.Community.Display.V1.FormattedValue"] ||
                                "Selected performer (name unavailable)";
                        }
                        var performer = element("div", (slots.length > 1 ? type.label + " " + (index + 1) + ": " : "") + name);
                        performer.className = "role-slot";
                        cell.append(performer);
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
            state = await controller.loadSetList();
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
                render();
            }
            busy = false;
            controls();
            message(error ? error.message || "Unable to update the set list. Refresh and try again." : success, !!error);
            var focus = focusId && document.getElementById(focusId);
            if (focus && focus.disabled && focus.dataset.opposite) focus = document.getElementById(focus.dataset.opposite);
            if (focus) focus.focus();
        }

        refresh.addEventListener("click", function () { return mutate(async function () {}, "Set list refreshed."); });
        controls();
        message("Loading set list...");
        try {
            await reload();
            message(state.canEdit ? "Organizers: use Up and Down to swap neighboring songs." : "Set list is read only.");
        } catch (error) {
            message(error.message || "Unable to load the set list.", true);
        }
        busy = false;
        controls();
    }

    if (typeof window !== "undefined") {
        window.addEventListener("DOMContentLoaded", function () {
            if (window.document.body.dataset.mode !== "setlist") return;
            Promise.resolve().then(function () { return start(window.document, window.parent.Xrm); }).catch(function (error) {
                var status = window.document.getElementById("status");
                status.textContent = error.message || "Open this page inside the Charity Concert app.";
                status.setAttribute("role", "alert");
            });
        });
    }

    return { calculate: calculate, orderSongs: orderSongs, start: start };
}());
