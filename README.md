# Stepwise

An FF7 encounter router that runs in the browser. Enter how far you travel on each screen, see every
random battle before it happens, mark where you walk or menu glitch, and take the result with you.

## Using it

1. Start from the included route, or choose **New → Blank route**.
2. For each screen enter the **Distance** (StepID plus eighths, such as `46 7/8`) and the
   **Encounter** value.
3. Pick **Walk**, **Stutter** or **Menu glitch** (keys `W`, `S`, `G`; `R` to run) and click or drag
   over the step ticks. Each battle also offers a one-click delay when a short walk will do it.
4. **Run notes** gives you printable, Markdown or text notes.
5. **Save route file** downloads a `.stepwise.json` file. Another runner can open it, or drop it on
   the page, and keep editing.

Your work is also kept in your browser's local storage. Nothing is uploaded anywhere.

## Credit and accuracy

The math and the included route come from the community `RepmStepCount` spreadsheet. The engine was
checked against Excel's results for all of its segments and for randomised walking and glitch inputs.

One intentional difference: when a single screen mixes walking and stutter-stepping, the sheet loses
some distance while adding fractions. Stepwise adds them correctly.

Unofficial fan tool, not affiliated with Square Enix.

## Running locally

No build step. Serve the folder with any static server, for example `python -m http.server`.
