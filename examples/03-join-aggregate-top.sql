-- title: Five table join, aggregate, TOP
-- description: Revenue per customer for one department in 2024. Joins, a hash aggregate and a Top N sort.
SELECT TOP (25)
       c.Country, c.Name,
       COUNT(DISTINCT o.OrderId) AS Orders,
       SUM(ol.Quantity * ol.UnitPrice * (1 - ol.Discount)) AS Revenue
FROM dbo.Customers AS c
JOIN dbo.Orders AS o ON o.CustomerId = c.CustomerId
JOIN dbo.OrderLines AS ol ON ol.OrderId = o.OrderId
JOIN dbo.Products AS p ON p.ProductId = ol.ProductId
JOIN dbo.Categories AS fam ON fam.CategoryId = p.CategoryId
JOIN dbo.Categories AS grp ON grp.CategoryId = fam.ParentCategoryId
WHERE o.OrderDate >= '2024-01-01' AND o.OrderDate < '2025-01-01'
  AND o.Status IN ('Shipped', 'Delivered')
  AND grp.ParentCategoryId = 3
GROUP BY c.Country, c.Name
ORDER BY Revenue DESC
OPTION (MAXDOP 1);
