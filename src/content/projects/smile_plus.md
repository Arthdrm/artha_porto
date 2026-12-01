---
name: "SMILE+: Building an End-to-End Data Pipeline for Automated Financial Reporting"
description: "An end-to-end data infrastructure that seamlessly integrate raw reports into operational Data Studio dashboards."
date: 2026-11-30
cover: "./images/smile_plus.png"
coverAlt: "SMILE+ end-to-end financial reporting data pipeline showcase"
logo:
  image: "./images/smile_plus_logo.png"
  fallback:
    text: "S"
    bgColor: "bg-indigo-500"

caseStudy:
  challenge: "The finance department lacked dashboards because budget data lived in complex PDF files, requiring slow, error-prone manual extraction with zero budget for tooling."
  solution: "I built SMILE+, a zero-budget ELT pipeline pairing a local Streamlit PDF-parsing app with a BigQuery/Dataform warehouse and cached Data Studio dashboards."
  results:
    - ""
---

## Overview


> A somewhat technical, somewhat personal recollection of what I built during my 6-month internship 😃
>
> — Author

![Overall Architecture.jpeg](./images/smile_plus/Overall_Architecture.jpeg)

SMILE+ is an end-to-end data pipeline that I built during my internship at BPJS Ketenagakerjaan Kanwil Banuspa (Bali, Nusa Tenggara, and Papua Regional Office). An upfront disclaimer, this project was more of a *case study* rather than a full-blown project. I named it SMILE+ which stands for **S**kipping **M**anual **I**ngestion and **L**agging **E**xcel (plus a proper data warehouse) as a reminder of the exact workflow bottleneck I was trying to solve. I mainly built this pipeline for the finance department, though there were other functionalities sprinkled here and there for other departments. The pipeline consists of 4 layers:

- **Ingestion Layer** → A Streamlit-based application where users can upload PDF/XLS reports (unstructured data).
- **Storage Layer** → BigQuery databases to store the parsed PDF data in a structured fashion (tabular data), alongside auxiliary/lookup data from the Excel files.
- **Caching Layer** →  Extract Data Connector used to connect BQ with Data Studio. I’ll explain why I chose this over the native BQ connector in a later section.
- **Presentation Layer →** Data Studio dashboards for end users (formerly known as Looker Studio).

The whole orchestration of data transformation (SQL transform) is handled by Dataform (GCP’s dbt).


## The Problems


What were the problems?

When I joined the organization, they already had working dashboards on Data Studio, but, for some reason, there was no dashboard for the finance department. It turned out, this happened because the data for the finance department wasn’t accessible from the company’s internal database.

To get their data, the finance department has to rely on reports pulled from the company's internal reporting system. The thing is, the data pulled from this system is provided in PDF format. To extract the tables from these PDF reports, they had to rely on a (paid) tool called Able2Extract (prior to the development of the ingestion pipeline). Once the raw data was extracted, they used Excel to transform it into operational tables. 

I noticed several problems with the existing procedure:

- There was no validation mechanism in place to check whether the data extraction or data cleaning processes was handled correctly.
- The process of cleaning up the data using Excel was very resource-intensive because a single report could contain hundreds of pages. So, it wasn’t uncommon for the office PC to lag when opening the XLS file.
- The final output (cleaned XLS) wasn’t even “complete”. The contents of some columns were truncated due to inefficient Excel formulas, while other essential information simply went missing because it wasn’t not located in the table section of the report (e.g. it was located in the header, the footer, the title, etc.)

From this, I compiled 4 primary objectives that I had to accomplish: 

1. Design a parsing algorithm for each type of financial report.
2. Create an accessible UI where non-technical users could easily run the parsing algorithms.
3. Store the parsed data in a durable storage system.
4. Develop dashboards for the finance department from scratch and feed the data from the storage system into them.

Also, at the time, I was given zero budget. So, I had to perform aggressive optimizations to ensure the solution incurred little or no cost.

## Building the PDF Parsing Algorithms


![15.png](./images/smile_plus/15.png)

Let’s start with the most essential component, the PDF parsing algorithms. I had to figure out how to extract the textual data embedded in these PDF reports, mainly from the table section into operational tables (Excel table)

The tables in these PDF reports are formatted in a proprietary layout, with merged columns, multi-level headers, repeated content, mixed granularities and other anomalies that prevent them from being clean tables. Not only that, these tables also don’t contain all of the content; other important information may be found in the header, title, or the footer.

The bottom line is, it’s a mess.

![The Current State of Affairs](./images/smile_plus/Freedesign_(4).png)

The Current State of Affairs

So, to actually extract the full content from these pdf reports, merely parsing the table section is not enough. I had to reconstruct the underlying “clean” table by incorporating other parts of the report as well. By clean, I mean a table where every row has the same level of granularity and there’s only a single-level header.

At first, I tried using a Java-based desktop tool called Tabula. Although it could extract the textual content from the tables in the PDF, the results were neither accurate nor consistent enough. There were missing columns, truncated content, and other parsing inaccuracies. 

![Tabula Github Page](./images/smile_plus/image.png)

Tabula Github Page

Looking for more customization, I switched to Python (in Google Colab). Initially, I was looking for a library that could automatically detect the location and boundary of tables and extract their content. I tried two libraries of this kind: `tabula-py` and `camelot`. Though they were more customizable than the Tabula app, I found it quite difficult to adjust their preconfigured table parsing algorithms (e.g., stream, lattice, hybrid, network) to produce an accurate extraction.

Then, I looked for a more “rudimentary” solution — a package that could extract the textual content from a PDF without being tied to a specific table parsing algorithm. I stumbled upon a library called `pdfplumber`, which fit this description well. I found it to be the most flexible and to produce the most accurate extraction.

Unlike the previous two libraries, `pdfplumber` allows us to explicitly define the table boundaries rather than relying on an automated guess. It doesn’t directly return a ready-to-use table after parsing (i.e., in the form of a panda DataFrame). Instead, it merely gives us a list of detected “rows” based on the specified parsing configuration. It’s up to us to reconstruct the underlying table.

```python
# Example of parsing result using pdfplumber
[
	['Col 1', 'Col 2', ..., 'Col N'], # First detected row
	['Col 1', 'Col 2', ..., 'Col N'], # Second detected row
	... # and so on...
]	
```

<aside>


💡**Side-note:**
The previous two libraries might offer the same capabilities and customization options as `pdfplumber`; I simply didn’t notice these features at the time.

</aside>

To extract the textual content from a PDF report, I first had to find the x-coordinate of each vertical column line (column boundary). 

![The Objective](./images/smile_plus/Freedesign_(6).png)

The Objective

These vertical lines divide the whole page (not just the table section) into a series of columns.

To find these coordinates, I would select one page from the PDF (as a sample page), convert it into an image, and project it onto a `plotly` graph. 

![Manual Document Inspection](./images/smile_plus/Freedesign_(7).png)

Manual Document Inspection

Hovering over each vertical column line, I manually recorded the x-coordinate displayed in the tooltip into a list. I chose to perform this step manually for every new report because the layout can change dramatically from one report to the next (to ensure the maximum extraction accuracy). Thankfully, within the same report, all tables share the same layout across all pages (so the column boundaries only need to be identified once).

After I collected the x-coordinates in pixels, 

```python
# A list of x-coordinates for all vertical lines
x_coordinates_px = [9, 610, 796, 985, 1173, 1359, 1548, 1735, 1923, 2108, 2366, 2557, 2660, 2756]
```

I needed to convert these coordinates from pixels to PDF points (about 1/72 of an inch) because PDFs are vector-based documents, not raster images.

The formula is as follow:

$$
\text{PDF Point} = \text{Pixel}~*~\frac{\text{Page Width}}{\text{Image Width}}
$$

If we were to draw vertical lines using these coordinates, the result would look exactly as expected. The lines would demarcate the page into a series of columns. 

![Visualizing Vertical Boundaries](./images/smile_plus/Freedesign_(11).png)

Visualizing Vertical Boundaries

The next step was to actually parse the text from the pdf. I divided the workflow into two stages: experimentation and orchestration. First, I would experiment with various preprocessing techniques on a single page from the pdf. Then, after I figured out how to reconstruct the clean table, I would orchestrate the all the preprocessing steps into a single function and test it on the full report. The code below shows how to extract the content out of a PDF page:

```python
with pdfplumber.open(pdf_path) as pdf:
	# Picking the first page as the sample page
  page = pdf.pages[0]

	# Defining the area of the table
  table_settings = {
      "vertical_strategy": "explicit",
      "horizontal_strategy": "text",
      "explicit_vertical_lines": pdf_x # We use the column boundaries here
  }
	
	# Extracting the "table" from the page
  table = page.extract_table(table_settings=table_settings)
```

What does each setting of `table_setting` mean?

- `“horizontal_strategy”: ”text”` → What qualifies as a row is determined by the vertical alignment of the text. Basically, words that more or less vertically aligned are grouped into a single row.
- `“vertical_strategy”: ”explicit”` → What qualifies as a column is explicitly determined by the vertical boundaries defined in the `explicit_vertical_lines` setting.
- `“explicit_vertical_lines”: pdf_x` → Explicit x-coordinates used as column boundaries (marking the start and end of each column).

The `table` variable contains a list of scanned rows, where each row is represented as a nested list. Although I named the variable `table`, it doesn’t only contain the table section of the page, but rather the entire content of the page. Another important detail is that all extracted values are represented as strings. Using `pandas`, I converted this table into a dataframe and performed several data-cleaning procedures, including:

- Removing rows that only contain empty strings in all columns.
- Merging wrapped text upward.
- Dropping descriptive rows (irrelevant/heading rows).
- Parsing number-based columns from strings to floats (financial numbers).
- Parsing additional information from the PDF’s header and incorporating it back into the table.

At this stage, I would create a tiny function for each preprocessing procedure. The exact operations applied may vary depending on the report. Once I had figured out all the necessary preprocessing steps, I would combine them into a unified function that could process an entire report. The following figure illustrates how the raw table is transformed into a clean DataFrame.

![Table Transformation](./images/smile_plus/ef0f5928-1bec-49b6-ab8b-2d0e58a6a8ff.png)

Table Transformation

In most reports that I worked with, there’s a grand total row at the very end of the report (or at the very end of each section of the report). I would utilize this row as an anchor row to perform a sanity check. This procedure checks whether any important rows accidentally get skipped/deleted the data cleaning process.

![The Grand Total/Aggregate Row](./images/smile_plus/Freedesign_(12).png)

The Grand Total/Aggregate Row

In general, we know that there are two types of columns: categorical and numerical/metrics. At its core, the sanity check function manually aggregates (sum) the metric columns (except percentages) and compares them against the detected/scanned aggregates (the grand total row). If it detects any differences between the manually calculated aggregates and the detected aggregates, it sends an alert to the user and halts the parsing process.

If the report doesn’t have a grand total row, it simply compares the detected final row number with the manually calculated row count.

One thing to note is that the sanity check function does operate under the assumption that `pdfplumber` accurately detects the PDF’s contents (no parsing errors). So far, I’ve never encountered any detection-related problems.

In summary, the procedure can be visualized as such:

![Overall Workflow For Developing The Parsing Algorithms](./images/smile_plus/image%201.png)

Overall Workflow For Developing The Parsing Algorithms

## Designing the Data Warehouse with BigQuery



![Freedesign (21).png](./images/smile_plus/Freedesign_(21).png)

After constructing the parsing algorithms, I had to figure out how and where to store the parsing results. At the time, other departments used Google Sheets to store their data, which was subsequently used as a data source for Data Studio (essentially treating Google Sheets as a database). So I thought, I would try to use Google Sheets as well to store the financial data. It seemed okay at first; in fact, I initially used Google Sheets as a data source for the dashboard prototypes. The finance staff would hand me a PDF report and I would pass the report to the parsing function (still in Colab at the time), through which the final parsed data would be copied to the designated sheet via Google Sheets API.

As time went on, I started to notice a few issues with Google Sheets:

1. It was extremely fragile. First, it was way too easy to mess with the schema (the header) of a table. While I could, for example, protect the header range to prevent unauthorized modifications, the ones with access could still accidentally edit the schema. Second, connecting and querying between two different sheets was extremely brittle. One time, there was an accident with one of the departments, where a sheet used as a data source for dashboards completely went blank. It turned out that its entire content (including its header) was queried from another sheet and there was a mistake in the query formula. This crashed all the dashboards that depended on this sheet, and the only way to recover them was through rollback (which erased several weeks’ worth of progress).
2. The size limit and the performance. At the time, the size limit was 10 million cells (which was recently increased to 20 million). Technically, we could save data in hundred of thousands of rows for a table with a dozen or so columns. But, even then, the performance would deteriorate long before we hit the technical limit. At the time, I had a table with roughly 100k rows and 12 columns, and it was already laggy. 

Ultimately, I came to the conclusion that Google Sheets isn’t really suitable as a database (which is quite apparent, but I wanted to try anyway 🤣).

Then, I decided to use BigQuery because it was the most suitable storage engine for my case and it was still within the Google ecosystem (easier integration). Because we were planning to store long-term historical data and establish data consistency across reports, I thought, “Why not design a data warehouse while we’re at it?”

The data warehouse consists of multiple stages/layers:

- **Staging Layer** → This is a transitory/landing stage for raw data coming from the ingestion pipeline (no modeling). I created this layer so that I wouldn’t have to reupload raw documents whenever there was a design change in the subsequent layers. Quoting from Google  ([What is ELT? | Google Cloud](https://cloud.google.com/discover/what-is-elt)):
    
    > *Because raw data is preserved in the target system, transformations can be iteratively developed, modified, or added as business requirements evolve. There's no need to re-ingest data from source systems if a transformation logic changes; you simply re-run the transformation on the already-loaded raw data.*
    > 
- **Warehouse Layer** → This is where the actual data modeling is applied. This layer acts as the Single-Source of Truth (SSOT) in the entire architecture. Tables are arranged into fact and dimension tables.
- **Marts Layer** → This layer contains pre-aggregated and denormalized tables. It serves as a consumption-ready interface that end-users (primarily BI tools) can access easily.

When designing the architecture, I would usually start by sketching it  on draw.io. I would identify all the tables in each layer, and all the relevant fields of each table. For tables in the warehouse and marts layers, I also traced the dependencies of each table by manually creating dependency graphs.

At the staging layer, I created tables to match the final parsing result structures. Additionally, I created tables for lookup Excel files. Overall, there are two types of tables in the staging layer: report and lookup. Since these tables had no upstream dependencies, I could go ahead and define them using DDL inside BQ. Then, I populated these tables with at least 1 batch of data through Colab so that I could develop the subsequent layers before the actual ingestion pipeline was fully developed.

As of 2026, Google provides around 1 TiB of query processing per month under BigQuery’s free tier.

![BigQuery’s Free Tier ](./images/smile_plus/image%202.png)

BigQuery’s Free Tier 

To minimize the risk of incurring costs by exceeding the provided monthly quota, I put a hard cap on the `Query usage per day`  quota to about 33 GiB.

![BigQuery’s Query Usage Per Day Limit](./images/smile_plus/image%203.png)

BigQuery’s Query Usage Per Day Limit

Furthermore, to optimize the query and scanning cost, all report-based staging tables are: 

- Partitioned at a daily granularity using a timestamp field called `ingestion_timestamp`, which records when a group of rows (a single parsed document) is loaded into BQ.
- Clustered by the most frequently used categorical fields (e.g. `branch_code`, `branch_name`).

I decided not to implement these measures on lookup-based staging tables since they are relatively small (< 100 rows). 

Additionally, I created tracker tables for report staging tables. These tables track which documents have been uploaded to BQ to prevent duplication. All tracker tables have 3 fields:

- `tracker_key` (Date/String) → Stores a unique identifier that distinguishes one document from another. It can be a date (for periodic snapshot reports) or a unique report string (for cumulative reports).
- `ingestion_timestamp` (Datetime) → Stores the exact timestamp when the document is uploaded into the corresponding table.
- `row_count` (Integer) → Stores how many rows are in the final parsed table.

That’s about it on BQ. From the warehouse layer onward, all transformations are handled by Dataform (not using direct SQL scripts in BQ).

One exception to this was the date dimension table (`dim_date`) , which resides in the warehouse layer. I intentionally created and populated this table directly inside BQ because, unlike the other dimension tables, it doesn’t really depend on other tables. It contains frequently used date attributes such as date, year, month name, and day name for a 45-year period.

![Date Dimension Table](./images/smile_plus/image%204.png)

Date Dimension Table

## Orchestrating Data Transformations With Dataform



![13.png](./images/smile_plus/13.png)

Before delving further into the section, let’s briefly discuss two fundamental concepts/terms:

1. **What is Dataform?**
2. **What is SQLX?**

First, at its core Dataform is an orchestration tool that helps users to develop, document, version control, and deploy SQL pipelines in BigQuery (it’s like native dbt for BQ). It allows us to maintain dependencies between tables and views through dependency graphs (DAG). Basically, Dataform brings a software development approach to building SQL pipelines

![[Welcoming Dataform to BigQuery: Create and manage your data transformations within your data warehouse | Google Cloud Blog](https://cloud.google.com/blog/products/data-analytics/welcoming-dataform-to-bigquery)](./images/smile_plus/image%205.png)

[Welcoming Dataform to BigQuery: Create and manage your data transformations within your data warehouse | Google Cloud Blog](https://cloud.google.com/blog/products/data-analytics/welcoming-dataform-to-bigquery)

Then, what about SQLX? SQLX (SQL Extension) is a superset to SQL which provides additional capabilities such as a dependency management system, automated data quality checks, and data documentations. In fact, we can’t create a plain SQL file inside Dataform, it must be in the SQLX format.

![SQLX Execution Flow](./images/smile_plus/image%206.png)

SQLX Execution Flow

Unlike a typical SQL script, a SQLX script must first be compiled to SQL before it can be executed. At the compilation time, Dataform also generates a dependency tree (DAG) based on `ref()` functions found in the individual SQLX scripts. The same code will be compiled to the same SQL every time (idempotent).

A single SQLX file is composed of **a config block and a SQL body**. In the config block, we can specify things like the table type, metadata, the target schema (target dataset), and assertions. The config block itself is optional, though. Thus, a plain SQL script (with no config block) is considered to be a valid SQLX (it only has to be saved to the `.SQLX` extension)

```sql
-- Config block (JSON syntax)
config {
	config_1: "value",
	...
}

-- SQL body (Typically a select statement)
SELECT 
	...
FROM
	...
```

To get started, we can access Dataform from BigQuery’s sub-menus.

![BigQuery’s Sub-menus](./images/smile_plus/Screenshot_2026-11-24_122811.png)

BigQuery’s Sub-menus

We can start by creating a repository. This repository is similar to a typical git repository and can later be connected to a remote git provider, such as GitLab or GitHub.

![Creating a Repository Inside Dataform](./images/smile_plus/image%207.png)

Creating a Repository Inside Dataform

Inside the repository, we can create multiple development workspaces. A development workspace is like a Git branch stored internally by Dataform. We can freely build and experiment inside a development workspace without worrying that the changes would affect the remote git repo.

![Creating a Development Workspace](./images/smile_plus/Screenshot_2026-11-24_122919.png)

Creating a Development Workspace

When we initialize an empty development workspace, we will be given this project structure. 

![Screenshot 2026-11-24 123021.png](./images/smile_plus/Screenshot_2026-11-24_123021.png)

What are they?

- `definitions/` (The “what”)
    
    This folder is the heart of our project. It contains all the scripts (`.sqlx` files) that defines our data warehouse objects. These include:
    
    - **Tables and views** → Transformation logics.
    - **Assertions** → Data quality tests.
    - **Operations** → SQL operations that don’t necessarily create tables (e.g. granting access).
    - **Declarations** → Declaration of raw/sources tables that aren't created directly by Dataform but exist in BQ. Unless declared, downstream sqlx transformations can’t refer to these raw tables.
- `includes/` (The “how”)
    
    This folder contains JS files that helps the development of SQL pipelines to be more modular and efficient. 
    
- `.gitignore`
    
    Just like a typical git repository, files/folder specified within a gitignore file are not going to be pushed into the remote repository. This include things such as local env setting, temporary files, etc.
    
- `workflow_settings.yaml`
    
    This file listed the default configurations/settings of the project. Common configs include:
    
    - `defaultProject` → Our GCP project ID
    - `defaultLocation` → The default project region
    
    We can always override these configs in the individual SQLX scripts.
    

Now that the preliminary knowledge is out of the way, let’s go back to the development journey. I started by declaring all of the staging tables so that they could be referenced later by other tables using the `ref()` function. Declaring means telling Dataform that the associated table already exists in BQ. To declare the existence of a table, we can use the SQLX script below: 

```sql
config {
    type: "declaration",
    schema: "staging" -- The dataset where the table reside
}

-- No SQL body is required.
```

After I declared all of the staging tables, I began to implement tables in the warehouse layer. From the warehouse layer onward, all tables are simultaneously declared and populated through the CTAS pattern (Create Table As Select), which is the default/preferred table creation method in Dataform.  I started with tables that had the least dependencies (only dependent on staging tables) which were the dimension tables. 

During development, I created two types of dimension tables: 

- **Table (standard table)** → Gets fully rebuilt from scratch on every run. This type of table is used when the table solely depends on a lookup staging table (data originating from Excel files).
    
    ```sql
    -- SQLX Script Structure Example
    config {
        type: "table",
        tags: <list_of_metadata_tags>,
        schema: <target_dataset_in_bq>,
        assertions: {
    		    -- Ensuring uniqueKey and non-null values in the specified columns
            uniqueKey: <list_of_cols>,
            nonNull: <list_of_cols>
        }
    }
    
    SELECT
    	...
    FROM
      ${ref(<lookup_stg_table_name>)}
    
    UNION ALL
    
    -- Inserting a dummy/sentinel row
    SELECT
      0 AS <primary_key>,
      <val_1>,
      <val_2>,
      <val_n>
    
    ```
    
    <aside>


    💡**Side-note:**
    Sentinel rows are subtitute rows that can be referenced by a fact table in the case of null/late arriving foreign keys. They enforce strict referential integrity (as a fallback value in coalesce) and make the loss of FKs analyzable. 

    </aside>
    
- **Incremental (Incremental Insert)** → Gets built from scratch on the first run (full scan), whereas only new rows are added/appended on subsequent runs. This pattern optimizes the number of rows scanned from the source table in each run. It’s typically used when the table depends on at least one report staging table (data originating from PDF reports), where categorical data accumulates over time (e.g., account information, budget types, etc.).
    
    ```sql
    -- SQLX Script Structure Example
    config {
        type: "incremental",
        tags: <list_of_metadata_tags>,
        schema: <target_dataset_in_bq>,
        assertions: {
            uniqueKey: <list_of_cols>,
            nonNull: <list_of_cols>
        }
    }
    
    -- Source CTE
    WITH source_data AS (
      SELECT DISTINCT 
        ...
      FROM ${ref(<report_stg_table_name>)} s
    
    	-- Incremental clause (evaluate to False when full-refresh option is enabled)
    	-- To only select those rows not yet processed by the current table since the last run
      ${when(incremental(), `
        WHERE s.ingestion_timestamp > (
          SELECT COALESCE(MAX(ingestion_timestamp), TIMESTAMP("2000-01-01"))
          FROM ${self()}
        )
      `)}
    
    ),
    
    -- Ingestion Timestamp Deduplication CTE
    deduplicated AS (
      SELECT
    		...
        MAX(ingestion_timestamp) AS ingestion_timestamp
      FROM source_data
      GROUP BY <list_of_cols>
    ),
    
    -- Final CTE (Ready to insert candidates)
    -- Joining with any additional lookup staging table
    final_new_rows AS (
      SELECT
    		...
      FROM deduplicated d
      LEFT JOIN ${ref(<lookup_stg_table_name>)} l 
        ON <condition>
    )
    
    -- Final rows to be inserted (Final Select)
    -- The when clause (guard clause) is used to ensure we're only inserting non-duplicate rows.
    SELECT *
    FROM final_new_rows f
    ${when(incremental(), `
      WHERE NOT EXISTS (
        SELECT 1
        FROM ${self()} d
        WHERE d.<primary_key> = f.<primary_key>
      )
    `)}
    
    -- Default/sentinel row (only inserted during the first run/full-refresh run)
    ${when(!incremental(), `
    UNION ALL
    SELECT
      0 AS <primary_key>,
      <val_1>,
      <val_2>,
      <val_n>
    `)}
    
    ```
    

Unfortunately, due to complexity, I decided to only implement SCD Type 1 (only saving the latest history) for all dimension tables. 

After I created all of the dimension tables, I began to create the fact tables. There are two types of fact tables, incremental and merge (incremental merge). Incremental fact table queries are structured just like incremental dimension table queries (with additional FK lookups). What’s new here is the merge table. To create a merge table, we have to configure two things in the config block:

- Set the table type to `incremental`.
- Specify one or more columns that uniquely identify each row in the `uniqueKey` property.

```sql
-- SQLX Script Structure Example
config {
    type: "incremental", -- Mandatory
    tags: <metadata_tags>,
    schema: <target_dataset>,
    partitionBy: <partition_col>,
    clusterBy: <cluster_col>,
    uniqueKey: <identifier_cols>, -- Mandatory 
    assertions: {
        uniqueKey: <list_of_cols>,
        nonNull: <list_of_cols>
    },
}

-- Source CTE
WITH source_data AS (
    SELECT 
		  ...
    FROM ${ref(<report_stg_table_name>)} s
    ${when(incremental(), `
        WHERE s.ingestion_timestamp > (
            SELECT COALESCE(MAX(ingestion_timestamp), TIMESTAMP("2000-01-01"))
            FROM ${self()}
        )
    `)}

),

-- Final CTE (Ready to insert candidates)
final_new_rows AS (
    SELECT
        ...       

    FROM source_data s

    -- Establishing dimension relationships
    LEFT JOIN ${ref(<dim_table_name>)} alias
        ON s.current_field = alias.reference_field
    ...
)

-- Final select
SELECT *
FROM final_new_rows 
```

The main difference between a merge and an incremental table is how they handle incoming duplicate rows (either completely identical rows or rows with matching `uniqueKey` columns). A merge table updates the existing row with the fields of the  incoming row while an incremental table either appends the same row twice or rejects it if a guard clause is defined. 

I used the merge pattern if the table was based on a cumulative report (e.g. year-to-date report), whereas I used the incremental pattern when it was based on a periodic snapshot report (e.g. daily, monthly or yearly reports).

After I defined all the tables in the warehouse layer (both fact and dimension), I moved to the marts layer. A marts table can be derived from one or more fact tables, and it’s always denormalized (pre-joined with dimension tables). Again, in this layer, there are two types of tables: 

- **Table (standard)** → This pattern is used when the marts table serves pre-aggregated metrics (e.g. quarterly or yearly metrics) where the values can change/get updated on every run.
- **Incremental** → This pattern is used when the marts table is simply a denormalized version of a snapshot fact table (typically with fewer columns than the original).

Having defined the scripts for tables in both layers, the next step was to configure a release config and a workflow config. As I mentioned earlier, before SQLX scripts can be executed, they must first be compiled. A release is a compilation of our repository at a specific git commit. When configuring a release, we can set the Git commitish (e.g. a branch/workspace name, a tag name or a hash), the compilation schedule/frequency, and other additional arguments to override the default compilation options.

![Configuring a Release](./images/smile_plus/image%208.png)

Configuring a Release

After that, I configured a workflow. A workflow is an execution pipeline/job that specifies how actions (scripts) should be executed (i.e., which scripts to execute, the mode of execution, when and how often they should be executed etc.). It must always be tied to a particular release (compiled code). 

For this project, I created an on-demand workflow to execute all scripts with the `marts` tag (marts tables).

![Configuring a Workflow](./images/smile_plus/image%209.png)

Configuring a Workflow

I checked two execution options: 

- **Include dependencies** → To run all upstream dependencies of the selected tables.
- **Execute as interactive job with high priority (default)** → Technically a default option that tells Dataform to execute the workflow as soon as the compute capacity is available.

The reason why I set the workflow to run on demand rather than on a recurring schedule was to match how the reports are updated by the end users.  The finance department updates its reports on an ad hoc basis rather than on a predictable schedule. If, for example, I schedule the workflow to run daily at 7:00 AM, but the staff updates the documents at 1:00 PM and 4:30 PM that day, the workflow will run before the actual updates and unnecessarily deplete the daily quota.

## Building the Ingestion Pipeline With Streamlit



![12.png](./images/smile_plus/12.png)

The next step was to package the parsing algorithms alongside other essential operations such as uploading reports into the data warehouse, executing the Dataform workflow, and updating lookup files into an accessible interface, such as a web app.

![Ingestion Pipeline Bridging Raw Reports and Data Warehouse](./images/smile_plus/image%2010.png)

Ingestion Pipeline Bridging Raw Reports and Data Warehouse

I decided to build the ingestion pipeline using Streamlit as it is one of the most accessible and fastest options. With Streamlit, I could create a web-based interface purely using Python without worrying about HTML, CSS, or JS. The app isn’t hosted anywhere; instead, it runs locally due to budget and safety concerns.

Honestly, I didn’t necessarily plan how to build the app beforehand 😂 (following diagrams or the like). Instead, it grew organically based on the staff’s needs at the time. The final version of SMILE+ has these features:

![SMILE+ Feature Map](./images/smile_plus/image%2011.png)

SMILE+ Feature Map

Though there are functionalities built for other departments (namely the Service department), the main functionality still revolves around the Finance department (parsing PDF reports, uploading them into BQ, updating lookup files, etc.).

Here’s the overall “tech” stack (well, they’re mostly python packages):

![SMILE+ Tech Stack](./images/smile_plus/image%2012.png)

SMILE+ Tech Stack

I would describe the tech stack as comprising four layers/groups of components: 

1. **Runtime and Launcher**: The app is powered by Python 3.14 and its dependencies are managed through `pipenv`. The app itself is bootstraped on Windows via a bat script (`run_app.bat`), which ensures both Python and `pipenv` are available on the host device, installs dependencies, and starts a local Streamlit server running the `main.py` script. 
2. **Frontend and UI Layer**: Built mainly with Streamlit. The interface manages operation routing, multi-file Excel and PDF uploads, data previews, and status feedback. Other libraries are also used, including `stqdm` for progress indicators, `pillow` for showing logos/icons, and `plotly` for visually calibrating PDF column boundary coordinates. 
3. **Data Processing Layer**: `pdfplumber` is exclusively used for PDF text extraction. Then, `pandas` and `numpy` are employed to transform raw parsing results into structured and readable DataFrames (ready to be loaded into BQ). For additional operations that require Excel I/O, `openpyxl` is used. 
4. **API Layer**: This layer is responsible for connecting the ingestion pipeline to the GCP ecosystem. Authentication is established via `google-auth` (using service account credentials). `google-cloud-bigquery` is used for schema-enforced loads and deduplication checks, while `google-cloud-dataform` is used to trigger the ad-hoc marts update workflow on Dataform.

Here’s an example of a sequence diagram that visualizes the Finance department’s data warehouse update flow:

![Data Warehouse Update Sequence Diagram](./images/smile_plus/image%2013.png)

Data Warehouse Update Sequence Diagram

Personally, I would classify the entire pipeline as an ELT pipeline rather than as an ETL pipeline. Though there are quite a lot of transformations applied by the SMILE+ app, those transformations are merely used to convert raw PDF reports into loadable DataFrames (tables). The majority of business transformations, lookup joins, aggregations, and data modeling happen inside BigQuery via Dataform. 

Finally, here’s a little demo of SMILE+ main features:

<figure class="notion-figure">
  <video autoplay loop muted playsinline preload="metadata" aria-label="Demo Clip">
    <source src="/videos/smile_plus_demo.mp4" type="video/mp4" />
  </video>
  <figcaption>Demo Clip</figcaption>
</figure>

## Designing Dashboards With Data Studio (Looker Studio)



![11.png](./images/smile_plus/11.png)

Now, the last piece of the puzzle was to develop monitoring dashboards. I chose to develop the dashboards in Looker Studio (now Data Studio) because the existing dashboards were all developed in it. 

I would say that there’s nothing particularly special about developing the dashboards. It was the usual process of adding charts, deploying control widgets, creating filters, etc. 

One thing that I’m particularly interested in discussing here is the data source. Because I was under a tight budget (well, the budget was essentially zero), I couldn’t directly connect the native BQ connector from the marts layer to the dashboards (live connection) as every interaction in the dashboards could potentially create new queries. I couldn’t predict how many interactions or how many people would interact with the dashboards in a single day, so as a safety measure, I used the Extract Data connector as the intermediate/caching layer between the native BQ connector and the dashboards. 

![Extract Data Connector Bridging Data Warehouse and Dashboards](./images/smile_plus/Freedesign_(18).png)

Extract Data Connector Bridging Data Warehouse and Dashboards

What the Extract Data connector essentially does is create a static snapshot of an existing data source. We can also enable the auto-update option to schedule an automatic snapshot refresh (daily, weekly, monthly). I specifically set the auto-update option to daily at 8:00 AM. With daily auto-updates in place, it essentially limits the number of scans/queries to the original BQ tables to once per day (unless users manually update the data sources). 

![Configuring the Extract Data Connector](./images/smile_plus/Freedesign_(20).png)

Configuring the Extract Data Connector

Now, the trade-offs:

Pros:

- Faster performance (since the data lives in Data Studio’s in-memory cache).
- Fewer quota consumption.

Cons:

- Less real-time freshness.
- The extracted data can’t exceed the 100 MB cap/750k rows.

With this approach, there was a problem with dashboards that display historical daily snapshot data. To prevent the underlying data from exceeding the 100 MB cap, I had to put a year-to-date limit on the Extract Data source. This means users cannot view snapshot data from previous years. To compensate for this, for longer-term trends (for example, yearly trends), I created a dedicated marts table which performs yearly aggregations to capture the bigger trends.

## Closing



At the end, I also created a small user guide covering how to install the ingestion pipeline, upload PDF reports to the data warehouse, trigger Dataform workflows, etc. I handed over both the SMILE+ app folder and the user guide as my final deliverables. 

![A Small User Guide](./images/smile_plus/image%2014.png)

A Small User Guide

I learned a lot from this experience, both technically and personally. I realized how heavily budget allocations affect technology choices and how crucial it is to handle and, more importantly, communicate trade-offs to stakeholders. 

That’s all, thank you for reading, see you in the next post 👋

