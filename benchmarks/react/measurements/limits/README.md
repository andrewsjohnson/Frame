# List and view limits

Measured December 26, 2026, for issue #83. Frame bounds the work of one update at 200,000 expressions. This records what the other two size limits cost and why they have the values they do.

## A list: 50,000 items (was 2,048)

Every item a host hands in is checked against its type, and that check is outside the work budget. The list limit bounds it. `lists.json` is written by `node benchmarks/react/list-limits.mjs` and holds the time to mount a program that pages a list after each kind of work, on Node 22 in the development container.

| In one update | 2,048 | 10,000 | 50,000 |
| --- | --- | --- | --- |
| Check the list and show one page | 2 ms | 5 ms | 23 ms |
| Sort by a number | 1 ms | 6 ms | 32 ms |
| Sort by text | 1 ms | 7 ms | 45 ms |
| Filter on a number | 2 ms | 6 ms | 30 ms |
| Filter on a number, then sort | 2 ms | 8 ms | 42 ms |
| Filter with `contains(lower(…), lower(…))` | 2 ms | 8 ms | refused |

With the list limit lifted for the measurement only, the largest list that fits the work budget was about 398,000 items to page, 198,000 to sort, 66,000 to filter on a number, 52,000 to filter then sort, and 39,000 to filter on text. So at 50,000 items the work budget, not the list limit, is what refuses a long update.

The whole data table (search, sortable headers, selection and a pager over 25 rows) was driven with React 19 in headless Chrome. Each time includes one animation frame.

| Items | Mount | Sort | Next page | Type in search |
| --- | --- | --- | --- | --- |
| 2,048 | 34 ms | 10 to 14 ms | 16 ms | 17 ms |
| 10,000 | 28 ms | 8 to 23 ms | 17 ms | 21 ms |
| 30,000 | 48 ms | 12 to 16 ms | 17 ms | 22 ms |
| 30,000, processor slowed four times | 149 ms | 49 to 58 ms | 16 ms | 82 ms |

## A view: 4,096 controls (unchanged)

A table of four-cell rows with no paging was mounted with React 19 in headless Chrome, then one press changed a cell in every row.

| Controls | Mount | Update | Mount, slowed four times | Update, slowed four times |
| --- | --- | --- | --- | --- |
| 800 | 37 ms | 15 ms | 39 ms | 24 ms |
| 4,000 | 52 ms | 29 ms | 149 ms | 82 ms |
| 10,000 | 100 ms | 67 ms | 432 ms | 240 ms |
| 20,000 | 197 ms | 138 ms | 803 ms | 441 ms |
| 50,000 | 542 ms | 290 ms | 2,010 ms | 1,143 ms |

The cost grows in step with the count. At the present limit a slowed processor takes about 80 ms for an update that touches the whole view. Doubling the limit doubles that, so the limit stays, and a long list is shown a page at a time.

## Not measured

Phones and other real constrained hardware (#17), and Safari.
