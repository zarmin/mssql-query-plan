-- title: Parallel hash joins
-- description: Whole table aggregation with a parallel plan - Gather Streams, an adaptive join and hash joins running in batch mode.
SELECT s.Country AS SupplierCountry, o.ShipCountry,
       COUNT_BIG(*) AS Lines,
       SUM(ol.Quantity * ol.UnitPrice) AS Gross
FROM dbo.OrderLines AS ol
JOIN dbo.Orders AS o ON o.OrderId = ol.OrderId
JOIN dbo.Products AS p ON p.ProductId = ol.ProductId
JOIN dbo.Suppliers AS s ON s.SupplierId = p.SupplierId
WHERE o.Status <> 'Cancelled'
GROUP BY s.Country, o.ShipCountry
ORDER BY Gross DESC
OPTION (USE HINT('ENABLE_PARALLEL_PLAN_PREFERENCE'), MAXDOP 4);
