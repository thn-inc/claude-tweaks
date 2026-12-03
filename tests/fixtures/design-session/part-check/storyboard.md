# Storyboard

## A run that finishes

The run starts, sends its work, and finishes with `outcome: done`.

## Interrupted run

The user stops the run. The log ends like this:

```
EVENT finished
outcome: interrupted
```

The event carries no `rewritten` field.

```
## Not a heading
```
