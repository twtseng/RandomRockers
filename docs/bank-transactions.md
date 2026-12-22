# Bank Transactions

Bank Transactions brings imported bank activity into Dataverse and provides a website for reviewing expenses. The website is publicly reachable, but its bank pages are restricted to administrators.

**Website:** [Bank Transactions](https://bt.powerappsportals.com/)

## Website

- **Home:** summarizes positive expenses by month and category, excluding income and transfers. Filter by month and category to see the matching groups and total. The latest available month is selected initially.
- **Recent:** lists up to 20 recent expense transactions, with their dates, amounts, and descriptions. Despite the page's description, it is not restricted to the last 30 days.
- **Last Import:** displays the most recent transaction modification time, or a message when no transactions are available. This is not necessarily the time a file was imported.
- Standard sign-in, profile, search, and access-denied pages support the site.

## Importing transactions

The importer processes supported checking and credit CSV formats when a file is attached to a bank-file record. It extracts the date, description, amount, and source, then creates or updates matching transactions to avoid creating a new record for every repeated import. Bank-file records retain the uploaded file and extracted text. Unsupported or malformed input can fail the import; large extracted text is truncated before processing.

## Model-driven app

A [Bank Transactions model-driven app](https://randomrockers.crm.dynamics.com/main.aspx?appid=ac615f79-6de4-4fb0-bb7f-855176f121cf) was created for administrators to work with transaction and bank-file records. It is not yet confirmed ready for use: its basic forms do not provide file upload, and publication and access need verification. Do not treat it as a completed upload interface.

## Source and maintenance

`BankTransactions/code/Plugin` contains the importer and its tests. The solution export is a point-in-time snapshot and predates later access and app changes. Assemblies and binary site assets are excluded from Git. Export current configuration, obtain the required binary assets, and validate changes in a non-production environment before deployment. Solution exports do not include transaction records or uploaded files.

The plugin's strong-name signing key is stored in Azure Key Vault. Keep signing keys and financial data out of source control.
