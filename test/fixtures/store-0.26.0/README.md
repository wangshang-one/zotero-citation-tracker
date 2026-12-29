# A store as 0.26.0 wrote it

`zotero-craft/` is the folder of the store of one computer after a normal end, written by
the code of 0.26.0 in a test run against the functions of the server of 0.26.0. The data are
made up. Do not write these files again with a later version: they show that a later version
opens what 0.26.0 left.

The computer was linked to an account and had sent its first changes; another computer had
sent some too. Then two more starts followed, in which the user marked a citation as read and
checked a second paper twice. Those three changes wait; the log holds the last two as well.

`expected.json` says what is in it:

- `account`: the user and the document of the account;
- `sent`: every batch that the server had taken, in this order, with the device it came from;
  sent again to an empty account, they bring it to `revision`;
- `waiting`: the changes that wait, with their numbers;
- `records`: everything that the store holds;
- `time`: the clock of the computer at the end.
