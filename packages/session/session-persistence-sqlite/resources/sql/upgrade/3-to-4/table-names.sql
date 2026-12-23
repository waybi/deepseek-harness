-- Every table of a version 3 database, to check it holds the event-row tables before relaxing the delete triggers.
SELECT name FROM sqlite_schema WHERE type = 'table';
