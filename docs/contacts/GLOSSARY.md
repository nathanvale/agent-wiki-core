# Contacts

The contacts capability's words: contact base, contact sources, the contact
rule, contact values, contact adapters, adapter prefixes, resolution and the
contact check. Words that [GLOSSARY.md](../../GLOSSARY.md) owns keep their
meaning here.

## Language

### Contacts

**Contacts capability**:
The capability that lets a wiki's records point at people and organizations
kept in an outside contact store.
_Avoid_: contacts add-on, contact sync, address book

**Contact base**:
The header fields that every record of someone a wiki's owner can contact
shares: its contact sources. Aliases stay a base field.

**Contact source**:
A pointer, in a record's header fields, to where a contact's details are
kept. It reads `<prefix>:<identifier>`. A record stores the pointer, never a
copy of a phone number or an email address.
_Avoid_: contact ID, contact link; handle (a handle is how a source names a
party)

**Contact rule**:
The rule that no contact value appears in a note's body, or in the record IDs,
item IDs and source locators of an ingestion batch.
_Avoid_: privacy rule, PII check

**Contact value**:
A phone number or an email address, wherever it appears.
_Avoid_: contact detail, personal data, PII

**Contact adapter**:
The part of the contacts capability that resolves contact sources for one
contact store. Each adapter has one adapter prefix.
_Avoid_: provider, integration, backend; connector (a connector pushes
evidence, and the core never runs one)

**Adapter prefix**:
The word before the colon in a contact source. It names the contact adapter
that resolves it.
_Avoid_: scheme, namespace, source type

**Resolution**:
What a contact adapter says about one contact source: found, missing or
unavailable. Unavailable carries a cause.
_Avoid_: lookup result, answer (an answer is what a record search comes to)

**Contact check**:
The read-only check of each contact source in a wiki through its contact
adapter. It attaches and changes nothing.
_Avoid_: contact sync, contact import

## Names in code

| Term | Folder or file | Symbols, routes and causes |
| --- | --- | --- |
| Contacts capability | `src/contacts/` | capability name `contacts` |
| Contact adapter | `src/contacts/adapters/` | one file per adapter prefix; type `ContactAdapter` |
| Resolution | inside `src/contacts/` | type `Resolution`: `found`, `missing`, `unavailable` |
| Contact value | `src/contact-values/rules.ts` | `contactValues`, types `ContactValue`, `ContactValueKind`, `ContactValueOptions` on `./notes`; batch finding kind `contact-value` |
| Adapter prefix | `src/contact-values/rules.ts` | option `adapterPrefixes` on `ContactValueOptions` (`./notes`) |
