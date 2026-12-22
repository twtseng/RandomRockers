# BankTransactions

Source for the Random Rockers bank-transaction importer, Dataverse tables/plugin, and the sanitized Power Pages template.

## Contents

- `solution/` - unpacked unmanaged `BankTransactions` solution exported from production. It contains the bank tables, plugin registration, and the rebuilt Power Pages site. Binary assets are excluded from Git.
- `code/Plugin/` - .NET Framework 4.6.2 Dataverse plugin and standalone test runner.
- `code/WebResources/` - bank-site web resource source.

## Requirements

- Power Platform CLI (`pac`) for solution pack/import operations.
- .NET SDK with .NET Framework 4.6.2 reference assemblies (restored through NuGet) for plugin builds/tests.
- The original RandomRockersV2Plugin strong-name private key, kept outside this repository at `..\private-keys\RandomRockersV2Plugin.snk` in this workspace. Do not generate a replacement key: the deployed plugin registration uses the public key associated with the existing key.

## Test

Run the plugin test program with the path to the existing private key:

```powershell
dotnet run --project .\code\Plugin\tests\PluginTests.csproj -c Release --property:StrongNameKeyPath="$(Resolve-Path ..\private-keys\RandomRockersV2Plugin.snk)"
```

The test project is a console runner, not an `xUnit`/`NUnit` project. The explicit `StrongNameKeyPath` property is required for compilation and is passed to the referenced plugin project.

## Solution workflow

Use the unpacked solution as the source of truth for Dataverse customizations. After changing solution components, pack it as an **unmanaged** solution with `pac solution pack`, then validate the package in a development environment before importing elsewhere. Never commit environment credentials, access tokens, or the signing key.

This export is a point-in-time production snapshot. It contains schema, site and plugin metadata, not bank transaction records. It predates the current site access restriction and model-driven app; obtain a fresh export before deploying. The rebuilt site is publicly reachable, but its bank pages are restricted to administrators. Verify authentication, access, and licensing before relying on changes in production.
