function setDefaultDate(executionContext) {
    var formContext = executionContext.getFormContext();
    if (!formContext.getAttribute("rr_date").getValue()) {
        formContext.getAttribute("rr_date").setValue(new Date());
    }
}
