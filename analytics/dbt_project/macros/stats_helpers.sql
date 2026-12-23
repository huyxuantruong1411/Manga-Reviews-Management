{% macro wilson_lower(k_expr, n_expr, z=1.96) -%}
case
    when {{ n_expr }} is null or {{ n_expr }} <= 0 then null
    else (
        (({{ k_expr }}::double / {{ n_expr }}::double) + ({{ z }} * {{ z }}) / (2.0 * {{ n_expr }}::double))
        - {{ z }} * sqrt(
            (({{ k_expr }}::double / {{ n_expr }}::double) * (1.0 - ({{ k_expr }}::double / {{ n_expr }}::double))
             + ({{ z }} * {{ z }}) / (4.0 * {{ n_expr }}::double)) / {{ n_expr }}::double
        )
    ) / (1.0 + ({{ z }} * {{ z }}) / {{ n_expr }}::double)
end
{%- endmacro %}

{% macro wilson_upper(k_expr, n_expr, z=1.96) -%}
case
    when {{ n_expr }} is null or {{ n_expr }} <= 0 then null
    else (
        (({{ k_expr }}::double / {{ n_expr }}::double) + ({{ z }} * {{ z }}) / (2.0 * {{ n_expr }}::double))
        + {{ z }} * sqrt(
            (({{ k_expr }}::double / {{ n_expr }}::double) * (1.0 - ({{ k_expr }}::double / {{ n_expr }}::double))
             + ({{ z }} * {{ z }}) / (4.0 * {{ n_expr }}::double)) / {{ n_expr }}::double
        )
    ) / (1.0 + ({{ z }} * {{ z }}) / {{ n_expr }}::double)
end
{%- endmacro %}

{% macro reliability_from_n(n_expr, low_min=3, med_min=10, high_min=25) -%}
case
    when {{ n_expr }} is null or {{ n_expr }} < {{ low_min }} then 'insufficient_data'
    when {{ n_expr }} < {{ med_min }} then 'low'
    when {{ n_expr }} < {{ high_min }} then 'medium'
    else 'high'
end
{%- endmacro %}

{# DuckDB 1.4.5 does not ship erfc()/erf(); use Abramowitz & Stegun 7.1.26 (|err| < 1.5e-7). #}
{% macro two_sided_normal_p(z_expr) -%}
case
    when {{ z_expr }} is null then null
    else (
        least(1.0, greatest(0.0,
            2.0 * (1.0 / sqrt(2.0 * pi())) * exp(-0.5 * ({{ z_expr }}) * ({{ z_expr }}))
            * (1.0 / (1.0 + 0.2316419 * abs({{ z_expr }})))
            * (
                0.319381530
                + (1.0 / (1.0 + 0.2316419 * abs({{ z_expr }}))) * (
                    -0.356563782
                    + (1.0 / (1.0 + 0.2316419 * abs({{ z_expr }}))) * (
                        1.781477937
                        + (1.0 / (1.0 + 0.2316419 * abs({{ z_expr }}))) * (
                            -1.821255978
                            + (1.0 / (1.0 + 0.2316419 * abs({{ z_expr }}))) * 1.330274429
                        )
                    )
                )
            )
        ))
    )
end
{%- endmacro %}
