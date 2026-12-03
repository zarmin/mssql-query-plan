-- title: UPDATE with a join
-- description: Data modification plan - recomputes order totals for one country. Runs inside a transaction that is rolled back.
BEGIN TRANSACTION;

UPDATE o
SET o.TotalAmount = t.Total
FROM dbo.Orders AS o
JOIN (SELECT ol.OrderId, SUM(ol.Quantity * ol.UnitPrice * (1 - ol.Discount)) AS Total
      FROM dbo.OrderLines AS ol
      GROUP BY ol.OrderId) AS t ON t.OrderId = o.OrderId
WHERE o.ShipCountry = 'HU'
  AND o.OrderDate >= '2025-01-01';

ROLLBACK TRANSACTION;
