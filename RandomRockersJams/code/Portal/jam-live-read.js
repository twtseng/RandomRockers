function get() {
    if (!Server.User) return JSON.stringify({ error: "Authentication required.", status: 401 });
    const table = Server.Context.QueryParameters["table"];
    let selection;
    switch (table) {
        case "rr_jams": selection = "rr_jamid,rr_name,rr_plannedstart,rr_startedat,rr_jamstatus,rr_description"; break;
        case "rr_jamparticipants": selection = "rr_jamparticipantid,rr_name,rr_playername,rr_isjamadmin,rr_participationstatus,_rr_jamid_value,_rr_contactid_value"; break;
        case "rr_jamsongs": selection = "rr_jamsongid,rr_name,rr_artist,rr_link,rr_durmins"; break;
        case "rr_jamsongroles": selection = "rr_jamsongroleid,rr_role,_rr_songid_value"; break;
        case "rr_jamknowledges": selection = "rr_jamknowledgeid,_rr_contactid_value,_rr_songroleid_value"; break;
        case "rr_jamsuggestions": selection = "rr_jamsuggestionid,rr_playorder,rr_notes,rr_isremoved,rr_removalreason,_rr_jamid_value,_rr_songid_value"; break;
        case "rr_jammessages": selection = "rr_jammessageid,rr_message,rr_playername,createdon,_rr_jamid_value,_rr_suggestionid_value"; break;
        case "rr_jamslots": selection = "rr_jamslotid,rr_role,_rr_suggestionid_value,_rr_selectedvolunteerid_value"; break;
        case "rr_jamvolunteers": selection = "rr_jamvolunteerid,rr_playername,_rr_contactid_value,_rr_slotid_value"; break;
        case "rr_jamplaies": selection = "rr_jamplayid,rr_name,rr_startedat,rr_endedat,rr_durationmins,rr_durationadjusted,_rr_jamid_value,_rr_suggestionid_value"; break;
        case "rr_jamplayplayers": selection = "rr_jamplayplayerid,rr_playername,_rr_playid_value,_rr_contactid_value"; break;
        default: return JSON.stringify({ error: "Unknown table.", status: 400 });
    }
    const cursor = Server.Context.QueryParameters["cursor"] || "";
    if (cursor.length > 16000) return JSON.stringify({ error: "Invalid continuation.", status: 400 });
    try {
        const options = "$select=" + selection + (cursor ? "&$skiptoken=" + encodeURIComponent(cursor) : "");
        const raw = Server.Connector.Dataverse.RetrieveMultipleRecords(table, options, true);
        const response = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!response || !response.IsSuccessStatusCode)
            return JSON.stringify({ error: "Data read failed.", status: response && response.StatusCode || 500 });
        const body = typeof response.Body === "string" ? JSON.parse(response.Body) : response.Body;
        if (!body || !Array.isArray(body.value)) return JSON.stringify({ error: "Invalid data response.", status: 500 });
        let next = "";
        if (body["@odata.nextLink"]) {
            const match = /[?&](?:\$|%24)skiptoken=([^&]+)/i.exec(body["@odata.nextLink"]);
            if (!match) return JSON.stringify({ error: "Invalid continuation.", status: 500 });
            next = decodeURIComponent(match[1]);
            if (!next || next.length > 16000) return JSON.stringify({ error: "Invalid continuation.", status: 500 });
        }
        return JSON.stringify({ value: body.value, next: next });
    } catch (error) {
        return JSON.stringify({ error: "Data read failed.", status: 500 });
    }
}
