-- title: Recursive CTE
-- description: Walks the category hierarchy with a recursive CTE (Index Spool and Table Spool), then joins products and order lines.
WITH tree AS (
    SELECT c.CategoryId, c.Name, c.CategoryId AS RootId, 0 AS Depth
    FROM dbo.Categories AS c
    WHERE c.ParentCategoryId IS NULL
    UNION ALL
    SELECT c.CategoryId, c.Name, t.RootId, t.Depth + 1
    FROM dbo.Categories AS c
    JOIN tree AS t ON t.CategoryId = c.ParentCategoryId
)
SELECT root.Name AS Department,
       COUNT(DISTINCT p.ProductId) AS Products,
       SUM(a.Quantity) AS Units
FROM tree AS t
JOIN dbo.Categories AS root ON root.CategoryId = t.RootId
JOIN dbo.Products AS p ON p.CategoryId = t.CategoryId
JOIN dbo.OrderLinesArchive AS a ON a.ProductId = p.ProductId
WHERE t.Depth = 2
GROUP BY root.Name
ORDER BY Units DESC
OPTION (MAXDOP 1);
