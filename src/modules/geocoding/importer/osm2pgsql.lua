local features = osm2pgsql.define_table({
    name = 'features',
    schema = 'geo_osm_stage',
    columns = {
        { column = 'osm_type', sql_type = 'char(1)', not_null = true },
        { column = 'osm_id', sql_type = 'bigint', not_null = true },
        { column = 'name', type = 'text' },
        { column = 'feature_class', type = 'text', not_null = true },
        { column = 'feature_type', type = 'text' },
        { column = 'tags', type = 'jsonb', not_null = true },
        { column = 'geom', type = 'geometry', projection = 4326, not_null = true },
    },
})

local rejected = osm2pgsql.define_table({
    name = 'rejected',
    schema = 'geo_osm_stage',
    columns = {
        { column = 'osm_type', sql_type = 'char(1)', not_null = true },
        { column = 'osm_id', sql_type = 'bigint', not_null = true },
        { column = 'reason', type = 'text', not_null = true },
    },
})

local function first_tag(tags, keys)
    for _, key in ipairs(keys) do
        local value = tags[key]
        if value and value ~= '' then
            return value
        end
    end
    return nil
end

local function classify(tags)
    local boundary = tags.boundary == 'administrative'
    if boundary and tags.admin_level == '2' then
        return 'country_boundary'
    end
    if tags['addr:housenumber'] or tags['addr:street'] or tags['addr:place'] then
        return 'address'
    end
    if tags.highway then
        return 'street'
    end
    if tags.place then
        return 'place'
    end
    if tags.amenity or tags.shop or tags.tourism or tags.office or tags.leisure then
        return 'poi'
    end
    if tags.building then
        return 'building'
    end
    if boundary then
        return 'boundary'
    end
    return 'feature'
end

local function searchable(tags, feature_class)
    return feature_class == 'country_boundary'
        or first_tag(tags, {
            'name', 'name:en', 'official_name', 'ref',
            'addr:housenumber', 'addr:street', 'addr:place',
            'place', 'highway', 'amenity', 'shop', 'tourism', 'office',
            'leisure', 'building', 'railway', 'aeroway', 'public_transport',
            'natural', 'waterway', 'landuse', 'boundary',
        }) ~= nil
end

local function feature_type(tags)
    return first_tag(tags, {
        'place', 'highway', 'amenity', 'shop', 'tourism', 'office',
        'leisure', 'building', 'railway', 'aeroway', 'public_transport',
        'natural', 'waterway', 'landuse', 'boundary',
    })
end

local function save(object, osm_type, geometry)
    local tags = object.tags
    local feature_class = classify(tags)
    if not searchable(tags, feature_class) then
        return
    end

    if not geometry or geometry:is_null() then
        rejected:insert({ osm_type = osm_type, osm_id = object.id, reason = 'missing_or_invalid_geometry' })
        return
    end

    features:insert({
        osm_type = osm_type,
        osm_id = object.id,
        name = first_tag(tags, { 'name', 'name:en', 'official_name', 'short_name', 'ref' }),
        feature_class = feature_class,
        feature_type = feature_type(tags),
        tags = tags,
        geom = geometry,
    })
end

function osm2pgsql.process_node(object)
    save(object, 'N', object:as_point())
end

function osm2pgsql.process_way(object)
    local tags = object.tags
    local wants_area = tags.area == 'yes'
        or (tags.area ~= 'no' and object.is_closed and (
            tags.building or tags.landuse or tags.amenity or tags.leisure
            or tags.tourism or tags.place or tags.natural or tags.boundary
            or tags.water or tags.shop or tags.office or tags.aeroway
            or tags.man_made
        ))
    save(object, 'W', wants_area and object:as_polygon() or object:as_linestring())
end

function osm2pgsql.process_relation(object)
    local tags = object.tags
    local geometry
    if tags.type == 'multipolygon' or tags.type == 'boundary' then
        geometry = object:as_multipolygon()
        if geometry:is_null() then
            geometry = object:as_multilinestring()
        end
    elseif tags.type == 'route' then
        geometry = object:as_multilinestring()
    end
    save(object, 'R', geometry)
end
