-- title: Columnstore, batch mode
-- description: Aggregation over a clustered columnstore index. The scan, the joins and the aggregate run in batch mode.
SELECT a.ShipCountry, YEAR(a.OrderDate) AS Year, cat.Name AS Family,
       SUM(a.Quantity) AS Units,
       SUM(a.Quantity * a.UnitPrice * (1 - a.Discount)) AS Revenue
FROM dbo.OrderLinesArchive AS a
JOIN dbo.Products AS p ON p.ProductId = a.ProductId
JOIN dbo.Categories AS cat ON cat.CategoryId = p.CategoryId
WHERE a.OrderDate >= '2023-01-01'
GROUP BY a.ShipCountry, YEAR(a.OrderDate), cat.Name
ORDER BY Revenue DESC;
