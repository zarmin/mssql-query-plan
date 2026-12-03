-- title: Index seek + key lookup
-- description: Nonclustered index seek on CustomerId, key lookup into the clustered index with a residual predicate on OrderDate.
SELECT o.OrderId, o.OrderDate, o.Status, o.TotalAmount
FROM dbo.Orders AS o
WHERE o.CustomerId = 4242
  AND o.OrderDate >= '2024-01-01';
