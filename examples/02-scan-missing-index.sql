-- title: Clustered index scan with a missing index
-- description: No index on OrderLines.ProductId, so the whole table is scanned and the optimizer suggests an index.
SELECT p.Name, ol.OrderId, ol.Quantity, ol.UnitPrice
FROM dbo.Products AS p
JOIN dbo.OrderLines AS ol ON ol.ProductId = p.ProductId
WHERE p.Name = N'Product 00042'
  AND ol.Quantity >= 3
OPTION (MAXDOP 1);
