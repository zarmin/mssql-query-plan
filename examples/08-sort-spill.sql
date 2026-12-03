-- title: Sort spilling to tempdb
-- description: The plan is optimized for a parameter value that matches no rows, but runs with one that matches 200000. The sort memory grant is far too small and it spills to tempdb.
DECLARE @minQuantity int = 1;

SELECT ol.OrderLineId, ol.OrderId, ol.ProductId, ol.Quantity, ol.UnitPrice
FROM dbo.OrderLines AS ol
WHERE ol.Quantity >= @minQuantity
  AND ol.OrderId <= 60000
ORDER BY ol.UnitPrice DESC, ol.Quantity DESC, ol.OrderLineId
OPTION (OPTIMIZE FOR (@minQuantity = 100), MAXDOP 1);
