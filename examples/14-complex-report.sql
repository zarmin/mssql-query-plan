-- title: Complex report (large plan)
-- description: Recursive CTE, a view, window functions, OUTER APPLY, EXISTS / NOT EXISTS and three UNION ALL branches. Good for trying zoom, coloring and the info boxes.
WITH tree AS (
    SELECT c.CategoryId, c.CategoryId AS DepartmentId, c.Name AS Department
    FROM dbo.Categories AS c
    WHERE c.ParentCategoryId IS NULL
    UNION ALL
    SELECT c.CategoryId, t.DepartmentId, t.Department
    FROM dbo.Categories AS c
    JOIN tree AS t ON t.CategoryId = c.ParentCategoryId
),
cust_year AS (
    SELECT v.CustomerId, YEAR(v.OrderDate) AS Yr,
           SUM(v.LineRevenue) AS Revenue,
           COUNT(DISTINCT v.OrderId) AS Orders
    FROM dbo.vOrderRevenue AS v
    WHERE v.Status IN ('Shipped', 'Delivered')
    GROUP BY v.CustomerId, YEAR(v.OrderDate)
),
ranked AS (
    SELECT cy.CustomerId, cy.Yr, cy.Revenue, cy.Orders,
           DENSE_RANK() OVER (PARTITION BY cy.Yr ORDER BY cy.Revenue DESC) AS RevenueRank,
           LAG(cy.Revenue) OVER (PARTITION BY cy.CustomerId ORDER BY cy.Yr) AS PreviousYearRevenue,
           SUM(cy.Revenue) OVER (PARTITION BY cy.Yr) AS YearTotal
    FROM cust_year AS cy
),
cust_dept AS (
    SELECT v.CustomerId, t.Department,
           SUM(v.LineRevenue) AS Revenue,
           ROW_NUMBER() OVER (PARTITION BY v.CustomerId ORDER BY SUM(v.LineRevenue) DESC) AS rn
    FROM dbo.vOrderRevenue AS v
    JOIN dbo.Products AS p ON p.ProductId = v.ProductId
    JOIN tree AS t ON t.CategoryId = p.CategoryId
    GROUP BY v.CustomerId, t.Department
),
country_year AS (
    SELECT a.ShipCountry, YEAR(a.OrderDate) AS Yr,
           SUM(a.Quantity * a.UnitPrice * (1 - a.Discount)) AS Revenue
    FROM dbo.OrderLinesArchive AS a
    GROUP BY a.ShipCountry, YEAR(a.OrderDate)
)
SELECT 'customer' AS RowType, r.Yr, c.Country, c.Name, c.Segment,
       r.Revenue, r.Orders, r.RevenueRank,
       r.Revenue - r.PreviousYearRevenue AS Growth,
       CAST(100.0 * r.Revenue / r.YearTotal AS decimal(9,4)) AS ShareOfYearPct,
       cy.Revenue AS CountryRevenue,
       fav.Department AS TopDepartment,
       lp.PaidAt AS LastPayment, lp.Method AS LastPaymentMethod,
       ret.ReturnedOrders
FROM ranked AS r
JOIN dbo.Customers AS c ON c.CustomerId = r.CustomerId
LEFT JOIN country_year AS cy ON cy.ShipCountry = c.Country AND cy.Yr = r.Yr
LEFT JOIN cust_dept AS fav ON fav.CustomerId = r.CustomerId AND fav.rn = 1
OUTER APPLY (
    SELECT TOP (1) pay.PaidAt, pay.Method
    FROM dbo.Orders AS o
    JOIN dbo.Payments AS pay ON pay.OrderId = o.OrderId
    WHERE o.CustomerId = r.CustomerId
    ORDER BY pay.PaidAt DESC
) AS lp
OUTER APPLY (
    SELECT COUNT(*) AS ReturnedOrders
    FROM dbo.Orders AS o
    WHERE o.CustomerId = r.CustomerId
      AND o.Status = 'Returned'
      AND YEAR(o.OrderDate) = r.Yr
) AS ret
WHERE r.RevenueRank <= 40
  AND EXISTS (SELECT 1
              FROM dbo.Orders AS o
              JOIN dbo.OrderLines AS ol ON ol.OrderId = o.OrderId
              JOIN dbo.Products AS p ON p.ProductId = ol.ProductId
              WHERE o.CustomerId = r.CustomerId AND p.Discontinued = 1)
  AND NOT EXISTS (SELECT 1
                  FROM dbo.Orders AS o
                  WHERE o.CustomerId = r.CustomerId
                    AND o.Status = 'Cancelled'
                    AND o.OrderDate >= '2025-06-01')

UNION ALL

SELECT 'supplier', YEAR(a.OrderDate), s.Country, s.Name, NULL,
       SUM(a.Quantity * a.UnitPrice * (1 - a.Discount)),
       COUNT(DISTINCT a.OrderId),
       DENSE_RANK() OVER (PARTITION BY YEAR(a.OrderDate)
                          ORDER BY SUM(a.Quantity * a.UnitPrice * (1 - a.Discount)) DESC),
       NULL, NULL, NULL, NULL, NULL, NULL, NULL
FROM dbo.OrderLinesArchive AS a
JOIN dbo.Products AS p ON p.ProductId = a.ProductId
JOIN dbo.Suppliers AS s ON s.SupplierId = p.SupplierId
GROUP BY YEAR(a.OrderDate), s.Country, s.Name, s.SupplierId

UNION ALL

SELECT 'department', YEAR(v.OrderDate), v.ShipCountry, t.Department, NULL,
       SUM(v.LineRevenue),
       COUNT(DISTINCT v.OrderId),
       NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
FROM dbo.vOrderRevenue AS v
JOIN dbo.Products AS p ON p.ProductId = v.ProductId
JOIN tree AS t ON t.CategoryId = p.CategoryId
WHERE v.OrderDate >= '2024-01-01'
GROUP BY YEAR(v.OrderDate), v.ShipCountry, t.Department

ORDER BY RowType, Yr, Revenue DESC
OPTION (MAXRECURSION 10);
