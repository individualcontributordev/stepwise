# Old route files must keep working

`route-v1.json` is a route file as version 1 of the app saved it. `route-v1.expected.json` is what
opening it gave: the loaded route, every fight, and the area names that files may refer to.

    node --test

Rules for changing the route format:

- Only add fields, and make a missing field behave as it did before.
- Never rename a saved value, such as an area name.
- If the shape has to change, raise `version` and convert older versions when loading. Never reject them.

**Do not add sample files as a habit.** One sample covers version 1. Add another only when a format or a
piece of logic cannot be tested with an existing one, such as a new `version`. A new optional field does not
need a new file.

**Do not edit `route-v1.json`.** It stands for files people already have. If a change in results is a
deliberate fix, regenerate the expected file with `UPDATE=1 node --test`, check the difference, and tell
runners what changed.
