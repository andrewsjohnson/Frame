# Incremental lists

A sorted, filtered list can update incrementally in Frame's general renderer. Keep the query in a derived field. Give every row a stable, unique key so its controls keep writing to the same record after a move.

```frame
record Issue { id: Int, title: String, priority: Int, open: Bool }

component Inbox(initial: List<Issue>) {
    state items = initial
    state term = ""
    let visible = items.filter(i => i.open && i.title.contains(term))
        .sortBy(i => i.priority)

    view {
        TextField("Search", bind term)
        for i in visible key i.id {
            Row {
                Text(i.title)
                Slider("Priority", bind i.priority, 1..5)
                Toggle("Open", bind i.open)
            }
        }
    }
}
```

The priority slider repositions an issue. Turning off **Open** removes the issue from the view and preserves it in `items`. Equal priorities retain their order in the current source list, including after insertions and reversals. Sorting [in a language](language.md#sort-in-a-language) updates incrementally too.

## What changes on each edit

With 1,000 open issues and an empty search, the example above produces these callback counts. Each row describes a separate change from that starting state.

| Change | Filter calls | Sort key calls |
| --- | ---: | ---: |
| First render | 1,000 | 1,000 |
| Change one priority | 1 | 1 |
| Close one issue | 1 | 0 |
| Append an open issue | 1 | 1 |
| Remove one record | 0 | 0 |
| Narrow the search | 1,000 | 0 |
| Clear that search with the original data and order | 0 | 0 |

The search predicate reads `term`. A new query checks every issue, but the matching issues retain their sort keys. A filter can remember one result that included the whole input. A downstream sort can also retain the widest sorted result for that source. Clearing a search can restore both when the data, predicate inputs and order match. There is no growing history of search strings.

Try changing an issue hidden by a search, reordering the source or switching the sort before clearing. Frame rechecks the affected work. A zero callback count does not imply zero render time. React may have to mount hundreds of rows again.

For an ordinary incremental edit, Frame scans the input to recognize records, materializes a new immutable output and checks writable keys. For a small change the scan is linear. The savings come from skipping predicate and key evaluations and merging changes into the previous order. A large reorder can require sorting many tied rows again. The [fixed keyed list optimization](updates.md) handles a separate case where list order and membership cannot change.

## What happens to filtered rows

Reusing a computed list saves predicate and ordering work. A host can still pay to recreate rows that previously left the DOM. Relay takes advantage of its 1,000-issue limit. Once a full board is visible, the host keeps that ordered list mounted and hides nonmatches. Searches affect keyboard navigation, selection and accessibility along with the visible results. A different sort or changed issue list discards the retained version. A first render with only partial results creates only matching rows.

This is a choice in the Relay host. Frame applications can use incremental collections without keeping filtered rows mounted.

## When reuse is safe

The general renderer examines `filter` and `sortBy` in derived fields, including operations in Frame helper functions. Their inputs must be scalar values or records of scalar fields. Direct lambdas and named functions can qualify. A checked, embedded JavaScript expression can participate. An opaque JavaScript implementation, a callback passed as data or a custom built-in takes the ordinary evaluation path.

Frame compares the complete record before reusing an answer for a freshly validated copy. Ambiguous matches can require extra evaluation. If a captured value changes, reuse requires an exact match with a retained result. A failed expression or view leaves the last successful results intact. Cached work still counts against Frame's expression budget.

## Server confirmations

When an optimistic field receives a successful response of the same type directly, Frame validates the reply against the declared result type. An unchanged record at the same list position can retain its immutable value. A corrected record gets a new value, even when its ID and revision match. A malformed reply still triggers rollback. Overlapping saves compare each reply with that save’s own proposal.

## Check a running component

With `mount(ir, { props, profile: true })`, read `getSnapshot().collections` after an edit. For each operation the report includes the derived field, source offset, input and output lengths, and counts for `evaluated` and `reused`. For `sortBy`, `sorted` counts entries placed into the order, including any reinserted ties. A field with unchanged dependencies skips the operation entirely.

Use `incremental: false` in the same mount options to compare the general renderer against full collection evaluation. The command below runs the equivalence, work limit and rollback tests from the SDK source directory.

```sh
node --test tests/collections13.test.mjs
```
