var CharityConcert = (function () {
    "use strict";

    var pending = new WeakMap();
    var notificationId = "charity-current-concert";

    async function songOnLoad(executionContext) {
        var form = executionContext.getFormContext();
        form.getControl("cha_concertid").setVisible(false);
        if (form.ui.getFormType() !== 1) {
            return;
        }
        if (pending.has(form)) {
            return pending.get(form);
        }

        var ready = false;
        form.data.entity.addOnSave(function (saveContext) {
            if (!ready) {
                saveContext.getEventArgs().preventDefault();
                form.ui.setFormNotification(
                    "Current Concert is not ready. Ask an organizer to check the setting, then reopen this form.",
                    "ERROR", notificationId);
            }
        });

        var operation = (async function () {
            try {
                var result = await Xrm.WebApi.retrieveMultipleRecords(
                    "environmentvariabledefinition",
                    "?$select=defaultvalue&$filter=schemaname eq 'cha_CurrentConcert'" +
                    "&$expand=environmentvariabledefinition_environmentvariablevalue($select=value)");
                if (result.entities.length !== 1) {
                    throw new Error("An organizer must configure Current Concert before songs can be proposed.");
                }
                var definition = result.entities[0];
                var values = definition.environmentvariabledefinition_environmentvariablevalue || [];
                if (values.length > 1) {
                    throw new Error("Current Concert has multiple values. Ask an organizer to keep just one.");
                }
                var value = values.length ? values[0].value : definition.defaultvalue;
                var id = String(value || "").trim();
                if (/^\{.*\}$/.test(id)) {
                    id = id.slice(1, -1);
                }
                if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
                    throw new Error("Current Concert must contain a Concert record ID. Ask an organizer to configure it.");
                }
                var concert = await Xrm.WebApi.retrieveRecord("cha_concert", id, "?$select=cha_name,statecode");
                if (concert.statecode !== 0) {
                    throw new Error("This concert is finalized. An organizer must reopen it before songs can be proposed.");
                }
                var attribute = form.getAttribute("cha_concertid");
                attribute.setValue([{ id: "{" + id + "}", name: concert.cha_name, entityType: "cha_concert" }]);
                attribute.setSubmitMode("always");
                ready = true;
                form.ui.clearFormNotification(notificationId);
            } catch (error) {
                form.ui.setFormNotification(error.message || "Unable to load Current Concert.", "ERROR", notificationId);
            }
        }());
        pending.set(form, operation);
        return operation;
    }

    return { songOnLoad: songOnLoad };
}());
