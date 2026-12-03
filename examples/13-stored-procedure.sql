-- title: Stored procedure, several statements
-- description: One EXEC produces a plan per statement inside the procedure (existence check, SELECT INTO a temp table, index build, two reports).
EXEC dbo.usp_CustomerReport @CustomerId = 17, @From = '2023-01-01';
