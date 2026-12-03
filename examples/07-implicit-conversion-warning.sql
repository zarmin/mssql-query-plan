-- title: Implicit conversion warning
-- description: A varchar column compared to an int literal. CONVERT_IMPLICIT on the column prevents a seek and raises a plan warning.
SELECT c.CustomerId, c.Name, c.Email
FROM dbo.Customers AS c
WHERE c.AccountCode = 104242;
