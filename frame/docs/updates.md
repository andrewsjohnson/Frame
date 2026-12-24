# Update impact

Use the compiler to trace a change from one field to the part of the screen that reads it. In the offline playground, open **Counter**, choose **Updates** and press **Add 1**. The field values change alongside their production update plan. The **Computations** tab shows how often the live preview actually evaluated each derived value.

From the SDK directory, inspect the same example in a terminal.

```sh
node bin/frame.mjs inspect Counter examples/Counter.frame
node bin/frame.mjs inspect Counter examples/Counter.frame --json
```

In VS Code, hover over `count` in the starter. You should see two text bindings, one control and a derived value called `twice`. A change to `count` can affect the title, the doubled readout and the enabled state of **Reset**. The reset control only needs a new value when the condition changes.

The inspection command describes the ordinary production plan. Try [Direct React builds](direct.md) for a small numeric or boolean control. For fixed keyed loops with a single child, the child now carries the row key. Fixed controls can render their native element without another component layer.

## First render and hydration

Creating a local store validates the initial inputs. The first React layout effect skips that work when it receives the same props object. A later set of props still goes through validation. Treat input records and arrays as immutable. The initial attachment produces no extra update in the profiler.

In a fixed list, a caption that reads only uneditable row fields needs no DOM ref. Frame checks all loops over the same state before making that decision. A text field bound in another loop can make the caption live. A caption that also reads a changing component prop continues to update. Style attributes for repeated row templates are reused only within the current render.

## Reading the report

| Item | Meaning |
| --- | --- |
| Local updates | A production React entry can update individual text bindings, controls and branches. |
| General renderer | The entry needs more runtime support. The first reason and its source location appear in the CLI. |
| As a standalone entry | The inspected child was analyzed as a separate entry. Inspect the parent to see how its child calls participate in the containing screen. |
| Text binding or control | A possible dependency in the compiled view. Two calls to the same child count separately. |
| Condition | A field can change which branch is mounted. Both arms appear in static counts. Only the selected arm runs. |
| Independent view region | A group of widgets that can reuse its previous output when its inputs are unchanged. |
| Row reuse | A keyed loop can reuse a row when its immutable item and other inputs are unchanged. A row that reads its position must also be in the same place. The count refers to loops, regardless of how many rows are present. |

The report predicts dependencies. It cannot tell you an exact number of DOM writes, React renders or milliseconds. The development inspector uses the general runtime to support history and hot edits. Use production builds for timing.

## Keep components small

A stateless child with scalar inputs and local derived values can participate in its parent's update plan. The compiler follows arguments separately at each call. Ordinary conditional content and local text inputs can also use this path. Stateful children, resources, host components, named slots and non-scalar data can require general rendering. A single local entry supports up to 31 inputs, fields and write statuses combined, 64 nested levels and 4,096 expanded views.

Use the data model that fits the problem. The general renderer reuses eligible static sections and keyed rows even when the surrounding screen needs a request, an editable list or other dynamic behavior. You can inspect the bundled task list with the following command.

```sh
node bin/frame.mjs inspect Tasks examples/Tasks.frame
```

Sort the tasks, search for one and toggle it. A binding follows the task ID through the sort and filter. Removing a row retires that binding. Shared labels, changed keys and replaced records can require new work. The list still checks uniqueness and can perform linear work for filtering, counting and reconciliation.

## Forms and server writes in 1.2

Open [Checkout](../demo/Playground.html#Checkout). Enter a team name. Choose three seats. The total is 81 and **Request quote** is enabled. Request a quote, then change the team name or seat count. The quote keeps the submitted values.

For a plain bound text field or a slider with a fixed label and range, React mounts the control and delivers its changes. Frame synchronizes the value and range readout after successful updates. A failed computation restores the previous value. A changing label or range, a submit handler or deferred editing uses a subscribed React control. A pair of plain text alternatives can share a span. The active label keeps its source position and alert role.

Run the following from the SDK directory in the full source archive.

```sh
node bin/frame.mjs inspect Editor docs/Save.frame
```

The [save editor](Save.frame) uses a parameterless `single action` with a scalar request and response. Its status affects the save button and two conditions. Only the title participates in the optimistic edit. Rejection restores the previous title while a newer draft stays editable. The same action cannot submit twice while pending. A local edit to a pending field takes precedence over a late reply.

Requests that invalidate reads, actions with payload parameters, typed refusal cases carrying data, and writes that allow concurrent calls to the same action use the general renderer. Both renderers run the same mutation protocol. The production plan applies to React module builds. The live debugger still uses the general renderer for replay and hot edits.

## Fixed keyed lists

For a list of scalar records initialized from a prop or literal, the compiler can prove that each non-key binding always writes to the same row. For example, the [issue board](../../benchmarks/react/Issues.frame) gives every issue an immutable ID. Each checkbox edits the status of one issue. The compiler can update that checkbox and adjust the open count by testing the old and new records. It can also update a second view of the same data.

From the source checkout, run this command inside the SDK folder.

```sh
node bin/frame.mjs inspect Issues ../benchmarks/react/Issues.frame
```

Look for **local updates in 1 fixed keyed loop**. The compiler reports dependencies for one instance of the template. If an outer input changes the count predicate, all records may be tested. If a total appears inside each row, a change to that total can update every row. Initial validation and rendering still visit the entire list.

This preview covers direct loops over list state with stable keys, built-in controls and fixed layouts. All views of the same list must use the same key. Local counts use a derived field with `count(items)` or `count(filter(items, item => ...))`. The compiler uses the general renderer for structural edits, computed list sources, nested loops, conditional branches, child component calls or server writes on a list screen. The debugger also keeps the general renderer. There is no new syntax or manual memoization.

See [incremental lists](collections.md) for computed collections and [profile an update](profiling.md) to compare the plan with actual work.

## Tool integration

For CLI consumers, inspect the selected entry's `components[].render` in the JSON report. Its `renderer` is `local`, `general`, `server` or `host`. General plans include the first `fallback` reason when available. Use `fields` for dependencies and `keyed` and `reusable` for loop counts. Node integrations can call `renderInsights(ir, componentName)` on checked Frame IR from the same SDK version.
